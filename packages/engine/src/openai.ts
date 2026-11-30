import { z } from "zod";
import { RefusalError, type LLM, type LlmRequest, type LlmResult, type ModelConfig } from "./llm.ts";
import type { LlmProvider } from "./providers.ts";

/** A failed request to an OpenAI-compatible provider. */
export class ProviderError extends Error {
  constructor(
    readonly provider: string,
    readonly status: number,
    detail: string,
  ) {
    super(
      status === 401 || status === 403
        ? `${provider} rejected the API key.`
        : status === 429
          ? `Rate limited by ${provider}.`
          : status === 0
            ? `Could not reach ${provider}${detail ? `: ${detail}` : "."}`
            : `${provider} error ${status}: ${detail}`,
    );
  }
}

interface Chunk {
  model?: string;
  choices?: { delta?: { content?: string | null; refusal?: string | null }; message?: { content?: string | null; refusal?: string | null } }[];
  error?: { message?: string };
}

type Extras = Record<string, unknown>;

/**
 * Any provider that speaks OpenAI-style chat completions: OpenAI, OpenRouter, Gemini's and
 * Groq's compatible endpoints, and local servers such as Ollama, LM Studio or vLLM.
 * Plain `fetch`, so it runs unchanged in the webview and in Bun.
 */
export class OpenAICompatLLM implements LLM {
  constructor(
    private provider: LlmProvider,
    private opts: { apiKey?: string; baseUrl: string },
    private models: ModelConfig,
  ) {}

  private messages(req: LlmRequest, systemExtra = ""): unknown[] {
    const system = [req.system, req.context, systemExtra].filter(Boolean).join("\n\n");
    const images = (req.images ?? []).map((img) => ({ type: "image_url", image_url: { url: `data:${img.mediaType};base64,${img.base64}` } }));
    return [
      { role: "system", content: system },
      { role: "user", content: images.length ? [...images, { type: "text", text: req.user }] : req.user },
    ];
  }

  private body(req: LlmRequest, extras: Extras, systemExtra?: string): Extras {
    return {
      model: req.tier === "fast" ? this.models.fast : this.models.smart,
      messages: this.messages(req, systemExtra),
      [this.provider.tokenParam ?? "max_tokens"]: req.maxTokens,
      ...extras,
    };
  }

  private async post(body: Extras, signal?: AbortSignal): Promise<Response> {
    let res: Response;
    try {
      res = await fetch(`${this.opts.baseUrl}/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(this.opts.apiKey ? { Authorization: `Bearer ${this.opts.apiKey}` } : {}) },
        body: JSON.stringify(body),
        signal,
      });
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") throw err;
      throw new ProviderError(this.provider.label, 0, err instanceof Error ? err.message : String(err));
    }
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      let detail = text.slice(0, 300);
      try {
        detail = (JSON.parse(text) as Chunk).error?.message ?? detail;
      } catch {
        // Not JSON: keep the raw text.
      }
      throw new ProviderError(this.provider.label, res.status, detail);
    }
    return res;
  }

  /**
   * Sends the request with the optional extras, and once more without them if the server rejects
   * the request as malformed: not every model or server knows every optional parameter.
   */
  private async send(req: LlmRequest, extras: Extras, optional: Extras, systemExtra?: string): Promise<Response> {
    try {
      return await this.post(this.body(req, { ...extras, ...optional }, systemExtra), req.signal);
    } catch (err) {
      const retry = err instanceof ProviderError && (err.status === 400 || err.status === 404 || err.status === 422) && Object.keys(optional).length > 0;
      if (!retry) throw err;
      return this.post(this.body(req, extras, systemExtra), req.signal);
    }
  }

  async stream(req: LlmRequest, onText: (delta: string, full: string) => void): Promise<LlmResult> {
    const started = performance.now();
    // Reasoning models answer sooner with less reasoning; the live tier always asks for the least.
    const effort = req.tier === "fast" ? "low" : (req.effort ?? this.models.smartEffort);
    const res = await this.send(req, { stream: true }, { reasoning_effort: effort === "xhigh" || effort === "max" ? "high" : effort });

    let ttftMs = -1;
    let full = "";
    let refusal = "";
    let model = req.tier === "fast" ? this.models.fast : this.models.smart;
    const handle = (line: string) => {
      if (!line.startsWith("data:")) return;
      const data = line.slice(5).trim();
      if (!data || data === "[DONE]") return;
      let chunk: Chunk;
      try {
        chunk = JSON.parse(data) as Chunk;
      } catch {
        return;
      }
      if (chunk.error) throw new ProviderError(this.provider.label, 500, chunk.error.message ?? "stream error");
      if (chunk.model) model = chunk.model;
      const delta = chunk.choices?.[0]?.delta;
      if (delta?.refusal) refusal += delta.refusal;
      if (delta?.content) {
        if (ttftMs < 0) ttftMs = performance.now() - started;
        full += delta.content;
        onText(delta.content, full);
      }
    };

    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop()!;
      for (const line of lines) handle(line);
    }
    handle(buffer);

    if (!full && refusal) throw new RefusalError("The model declined this request.");
    const totalMs = performance.now() - started;
    return { text: full, timing: { ttftMs: ttftMs < 0 ? totalMs : ttftMs, totalMs, model } };
  }

  async json<T>(req: LlmRequest, schema: z.ZodType<T>): Promise<T> {
    const jsonSchema = z.toJSONSchema(schema);
    // The server enforces the schema where it can. The instructions carry it too, for servers
    // that ignore or reject `response_format`; the reply is validated here either way.
    const res = await this.send(
      req,
      {},
      { response_format: { type: "json_schema", json_schema: { name: "result", schema: jsonSchema } } },
      `Reply with a single JSON object and nothing else. It must match this JSON Schema:\n${JSON.stringify(jsonSchema)}`,
    );
    const message = ((await res.json()) as Chunk).choices?.[0]?.message;
    if (!message?.content && message?.refusal) throw new RefusalError("The model declined this request.");
    const text = message?.content ?? "";
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start < 0 || end <= start) throw new Error(`${this.provider.label} did not return JSON.`);
    return schema.parse(JSON.parse(text.slice(start, end + 1)));
  }
}
