import { afterAll, beforeAll, expect, test } from "bun:test";
import { z } from "zod";
import { createLlm, describeLlmError, listModels, tierReady, type TierSettings } from "../src/index.ts";

/** A stand-in OpenAI-compatible server that records what it was sent. */
const seen: { path: string; auth: string | null; body: Record<string, unknown> }[] = [];
let server: ReturnType<typeof Bun.serve>;
let strict = false;

const sse = (chunks: unknown[]) =>
  new Response(chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") + ": keep-alive\n\ndata: [DONE]\n\n", {
    headers: { "Content-Type": "text/event-stream" },
  });

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);
      const auth = req.headers.get("authorization");
      if (url.pathname === "/v1/models") return Response.json({ data: [{ id: "small" }, { id: "big" }] });
      const body = (await req.json()) as Record<string, unknown>;
      seen.push({ path: url.pathname, auth, body });
      if (auth === "Bearer bad") return Response.json({ error: { message: "nope" } }, { status: 401 });
      // An older server: rejects parameters it does not know.
      if (strict && ("reasoning_effort" in body || "response_format" in body))
        return Response.json({ error: { message: "Unrecognized request argument" } }, { status: 400 });
      if (body.stream)
        return sse([
          { model: "small-2026", choices: [{ delta: { content: "SAY: Hel" } }] },
          { choices: [{ delta: { content: "lo" } }] },
          { choices: [{ delta: {} }] },
        ]);
      return Response.json({ choices: [{ message: { content: '```json\n{"title":"Two Sum","n":2}\n```' } }] });
    },
  });
});
afterAll(() => server.stop(true));

const tier = (extra: Partial<TierSettings> = {}): TierSettings => ({
  provider: "custom",
  model: "small",
  baseUrl: `http://127.0.0.1:${server.port}/v1/`,
  ...extra,
});
const request = { tier: "fast" as const, system: "sys", context: "ctx", user: "hi", maxTokens: 100 };

test("streams text and reports the model that answered", async () => {
  seen.length = 0;
  const llm = createLlm({ fast: tier({ apiKey: "k" }), smart: tier({ model: "big" }) });
  const deltas: string[] = [];
  const res = await llm.stream(request, (d) => deltas.push(d));
  expect(res.text).toBe("SAY: Hello");
  expect(deltas).toEqual(["SAY: Hel", "lo"]);
  expect(res.timing.model).toBe("small-2026");
  expect(seen[0]!.path).toBe("/v1/chat/completions");
  expect(seen[0]!.auth).toBe("Bearer k");
  expect(seen[0]!.body.model).toBe("small");
  expect(seen[0]!.body.reasoning_effort).toBe("low");
  expect((seen[0]!.body.messages as { content: string }[])[0]!.content).toBe("sys\n\nctx");
});

test("routes each tier to its own model and sends images", async () => {
  seen.length = 0;
  const llm = createLlm({ fast: tier(), smart: tier({ model: "big" }), smartEffort: "xhigh" });
  await llm.stream({ ...request, tier: "smart", images: [{ mediaType: "image/png", base64: "AAAA" }] }, () => {});
  expect(seen[0]!.body.model).toBe("big");
  expect(seen[0]!.body.reasoning_effort).toBe("high");
  expect(seen[0]!.auth).toBeNull();
  const user = (seen[0]!.body.messages as { content: { type: string; image_url?: { url: string } }[] }[])[1]!.content;
  expect(user[0]!.image_url!.url).toBe("data:image/png;base64,AAAA");
});

test("retries without optional parameters on a server that rejects them", async () => {
  seen.length = 0;
  strict = true;
  try {
    const llm = createLlm({ fast: tier(), smart: tier() });
    expect((await llm.stream(request, () => {})).text).toBe("SAY: Hello");
    expect(seen).toHaveLength(2);
    expect("reasoning_effort" in seen[1]!.body).toBe(false);
    const parsed = await llm.json(request, z.object({ title: z.string(), n: z.number() }));
    expect(parsed).toEqual({ title: "Two Sum", n: 2 });
    expect("response_format" in seen.at(-1)!.body).toBe(false);
    expect((seen.at(-1)!.body.messages as { content: string }[])[0]!.content).toContain("JSON Schema");
  } finally {
    strict = false;
  }
});

test("structured output is validated against the schema", async () => {
  const llm = createLlm({ fast: tier(), smart: tier() });
  expect(llm.json(request, z.object({ missing: z.string() }))).rejects.toThrow();
});

test("a rejected key reads as a key problem", async () => {
  const llm = createLlm({ fast: tier({ apiKey: "bad" }), smart: tier() });
  const err = await llm.stream(request, () => {}).catch((e: unknown) => e);
  expect(describeLlmError(err)).toBe("Your own server rejected the API key.");
});

test("lists models and knows when a tier is usable", async () => {
  expect(await listModels(tier())).toEqual(["big", "small"]);
  expect(await listModels({ provider: "openai" })).toEqual([]);
  expect(tierReady(tier())).toBe(true);
  expect(tierReady({ provider: "custom", model: "m" })).toBe(false);
  expect(tierReady({ provider: "openrouter" })).toBe(false);
  expect(tierReady({ provider: "openrouter", apiKey: "k" })).toBe(true);
});
