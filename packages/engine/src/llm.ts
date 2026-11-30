import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { z } from "zod";
import type { Timing } from "./types.ts";

/**
 * Two tiers run in parallel:
 *  - fast:  live insights after each answer and shared-screen reading, where latency matters.
 *  - smart: the CV brief and the report, where depth matters more.
 */
export type Tier = "fast" | "smart";
export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

export interface ModelConfig {
  fast: string;
  smart: string;
  smartEffort: Effort;
}

export const DEFAULT_MODELS: ModelConfig = {
  fast: "claude-haiku-5-5",
  smart: "claude-opus-5-5",
  smartEffort: "medium",
};

export interface ImageInput {
  mediaType: "image/png" | "image/jpeg" | "image/webp";
  base64: string;
}

export interface LlmRequest {
  tier: Tier;
  /** Stable instructions: cached. */
  system: string;
  /** Stable per-interview context: cached after `system`. */
  context?: string;
  /** Volatile part: the question, the transcript, the screenshot. */
  user: string;
  images?: ImageInput[];
  maxTokens: number;
  effort?: Effort;
  signal?: AbortSignal;
}

export interface LlmResult {
  text: string;
  timing: Timing;
}

export interface LLM {
  stream(req: LlmRequest, onText: (delta: string, full: string) => void): Promise<LlmResult>;
  json<T>(req: LlmRequest, schema: z.ZodType<T>): Promise<T>;
}

export class RefusalError extends Error {}

function systemBlocks(req: LlmRequest): Anthropic.TextBlockParam[] {
  const blocks: Anthropic.TextBlockParam[] = [{ type: "text", text: req.system }];
  if (req.context) blocks.push({ type: "text", text: req.context });
  // One breakpoint on the last stable block caches instructions + interview context together.
  blocks[blocks.length - 1]!.cache_control = { type: "ephemeral" };
  return blocks;
}

function userContent(req: LlmRequest): Anthropic.ContentBlockParam[] {
  const content: Anthropic.ContentBlockParam[] = (req.images ?? []).map((img) => ({
    type: "image",
    source: { type: "base64", media_type: img.mediaType, data: img.base64 },
  }));
  content.push({ type: "text", text: req.user });
  return content;
}

export class AnthropicLLM implements LLM {
  private client: Anthropic;

  constructor(
    opts: { apiKey?: string; browser?: boolean } = {},
    private models: ModelConfig = DEFAULT_MODELS,
  ) {
    this.client = new Anthropic({
      apiKey: opts.apiKey,
      dangerouslyAllowBrowser: opts.browser,
      maxRetries: 1,
    });
  }

  async stream(req: LlmRequest, onText: (delta: string, full: string) => void): Promise<LlmResult> {
    const started = performance.now();
    let ttftMs = -1;
    let full = "";
    const onDelta = (delta: string) => {
      if (ttftMs < 0) ttftMs = performance.now() - started;
      full += delta;
      onText(delta, full);
    };
    const base = {
      max_tokens: req.maxTokens,
      system: systemBlocks(req),
      messages: [{ role: "user" as const, content: userContent(req) }],
    };

    let model: string;
    let stopReason: string | null;
    if (req.tier === "fast") {
      model = this.models.fast;
      // Latency first: lowest effort, and no thinking on the models that allow turning it off.
      const thinking = model.startsWith("claude-haiku") ? { thinking: { type: "disabled" as const } } : {};
      const s = this.client.messages.stream(
        { ...base, model, ...thinking, output_config: { effort: "low" } },
        { signal: req.signal },
      );
      s.on("text", onDelta);
      stopReason = (await s.finalMessage()).stop_reason;
    } else {
      model = this.models.smart;
      // Server-side fallback: if a safety classifier declines, the API reruns on a fallback model.
      // Haiku does not support it.
      const fallback = model.startsWith("claude-haiku")
        ? {}
        : { betas: ["server-side-fallback-2026-07-01" as const], fallbacks: "default" as const };
      const s = this.client.beta.messages.stream(
        {
          ...base,
          model,
          ...fallback,
          output_config: { effort: req.effort ?? this.models.smartEffort },
        },
        { signal: req.signal },
      );
      s.on("text", onDelta);
      const msg = await s.finalMessage();
      stopReason = msg.stop_reason;
      model = msg.model;
    }
    if (stopReason === "refusal" && !full) throw new RefusalError("The model declined this request.");
    const totalMs = performance.now() - started;
    return { text: full, timing: { ttftMs: ttftMs < 0 ? totalMs : ttftMs, totalMs, model } };
  }

  async json<T>(req: LlmRequest, schema: z.ZodType<T>): Promise<T> {
    const model = req.tier === "fast" ? this.models.fast : this.models.smart;
    const res = await this.client.messages.parse(
      {
        model,
        max_tokens: req.maxTokens,
        system: systemBlocks(req),
        messages: [{ role: "user", content: userContent(req) }],
        output_config: {
          format: zodOutputFormat(schema),
          effort: req.tier === "fast" ? "low" : (req.effort ?? this.models.smartEffort),
        },
      },
      { signal: req.signal },
    );
    if (res.stop_reason === "refusal") throw new RefusalError("The model declined this request.");
    if (res.parsed_output == null) throw new Error(`Structured output did not parse (stop_reason: ${res.stop_reason}).`);
    return res.parsed_output;
  }
}

/** Human-readable message for any LLM failure. */
export function describeLlmError(err: unknown): string {
  if (err instanceof Anthropic.AuthenticationError) return "Invalid Anthropic API key.";
  if (err instanceof Anthropic.RateLimitError) return "Rate limited by the Anthropic API.";
  if (err instanceof Anthropic.APIConnectionError) return "Could not reach the Anthropic API.";
  if (err instanceof Anthropic.APIError) return `Anthropic API error ${err.status}: ${err.message}`;
  return err instanceof Error ? err.message : String(err);
}

export function isAbort(err: unknown): boolean {
  return err instanceof Anthropic.APIUserAbortError || (err instanceof Error && err.name === "AbortError");
}
