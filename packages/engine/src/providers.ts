import type { z } from "zod";
import { AnthropicLLM, DEFAULT_MODELS, type Effort, type LLM, type LlmRequest, type LlmResult } from "./llm.ts";
import { OpenAICompatLLM } from "./openai.ts";

/**
 * A model provider the user can bring a key for. Add one by adding an entry here: anything that
 * speaks the OpenAI chat-completions protocol needs no code.
 */
export interface LlmProvider {
  id: string;
  label: string;
  /** Wire protocol: Anthropic's Messages API, or OpenAI-style chat completions. */
  api: "anthropic" | "openai";
  /** API root, without a trailing slash. Empty for `custom`, where the user supplies it. */
  baseUrl: string;
  /** Environment variable the evals and the desktop app read the key from. */
  keyEnv: string;
  /** False for a server of your own, which may not ask for a key. */
  needsKey: boolean;
  /** Default model per tier; also the first suggestions in Settings. */
  fast: string;
  smart: string;
  /** Name of the output-limit parameter. OpenAI's newer models only accept `max_completion_tokens`. */
  tokenParam?: "max_tokens" | "max_completion_tokens";
}

export const CUSTOM_PROVIDER = "custom";

export const LLM_PROVIDERS: Record<string, LlmProvider> = {
  anthropic: {
    id: "anthropic",
    label: "Anthropic",
    api: "anthropic",
    baseUrl: "https://api.anthropic.com",
    keyEnv: "ANTHROPIC_API_KEY",
    needsKey: true,
    fast: DEFAULT_MODELS.fast,
    smart: DEFAULT_MODELS.smart,
  },
  openai: {
    id: "openai",
    label: "OpenAI",
    api: "openai",
    baseUrl: "https://api.openai.com/v1",
    keyEnv: "OPENAI_API_KEY",
    needsKey: true,
    fast: "gpt-5.4-mini",
    smart: "gpt-5.4",
    tokenParam: "max_completion_tokens",
  },
  openrouter: {
    id: "openrouter",
    label: "OpenRouter",
    api: "openai",
    baseUrl: "https://openrouter.ai/api/v1",
    keyEnv: "OPENROUTER_API_KEY",
    needsKey: true,
    fast: "anthropic/claude-haiku-5.5",
    smart: "anthropic/claude-opus-5.5",
  },
  google: {
    id: "google",
    label: "Google Gemini",
    api: "openai",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    keyEnv: "GEMINI_API_KEY",
    needsKey: true,
    fast: "gemini-3.8-flash",
    smart: "gemini-3.1-pro-preview",
  },
  groq: {
    id: "groq",
    label: "Groq",
    api: "openai",
    baseUrl: "https://api.groq.com/openai/v1",
    keyEnv: "GROQ_API_KEY",
    needsKey: true,
    fast: "llama-3.3-70b-versatile",
    smart: "openai/gpt-oss-120b",
  },
  [CUSTOM_PROVIDER]: {
    id: CUSTOM_PROVIDER,
    label: "Your own server",
    api: "openai",
    baseUrl: "",
    keyEnv: "COACH_API_KEY",
    needsKey: false,
    fast: "",
    smart: "",
  },
};

export const DEFAULT_PROVIDER = "anthropic";

/** Which provider, model and credentials one tier runs on. */
export interface TierSettings {
  provider: string;
  /** Empty means the provider's default for the tier. */
  model?: string;
  apiKey?: string;
  /** Only for `custom`: the address of an OpenAI-compatible server. */
  baseUrl?: string;
}

export interface LlmSettings {
  fast: TierSettings;
  smart: TierSettings;
  smartEffort?: Effort;
  /** True inside a webview, where the Anthropic SDK needs to be told a browser is intended. */
  browser?: boolean;
}

const trimUrl = (url: string | undefined) => (url ?? "").trim().replace(/\/+$/, "");

/** True when the tier has what its provider needs to make a request. */
export function tierReady(tier: TierSettings): boolean {
  const provider = LLM_PROVIDERS[tier.provider];
  if (!provider) return false;
  if (provider.id === CUSTOM_PROVIDER) return !!trimUrl(tier.baseUrl) && !!tier.model;
  return !provider.needsKey || !!tier.apiKey;
}

/** The model id a tier resolves to. */
export function tierModel(tier: TierSettings, which: "fast" | "smart"): string {
  return tier.model?.trim() || LLM_PROVIDERS[tier.provider]?.[which] || "";
}

function single(tier: TierSettings, which: "fast" | "smart", opts: LlmSettings): LLM {
  const provider = LLM_PROVIDERS[tier.provider];
  if (!provider) throw new Error(`Unknown model provider "${tier.provider}". Available: ${Object.keys(LLM_PROVIDERS).join(", ")}`);
  const model = tierModel(tier, which);
  const models = { fast: model, smart: model, smartEffort: opts.smartEffort ?? DEFAULT_MODELS.smartEffort };
  if (provider.api === "anthropic") return new AnthropicLLM({ apiKey: tier.apiKey || undefined, browser: opts.browser }, models);
  return new OpenAICompatLLM(provider, { apiKey: tier.apiKey, baseUrl: trimUrl(tier.baseUrl) || provider.baseUrl }, models);
}

/**
 * Builds the model client from settings. The two tiers can run on different providers, so the
 * live answers can use the fastest host while code and diagrams use the strongest model.
 */
export function createLlm(opts: LlmSettings): LLM {
  const fast = single(opts.fast, "fast", opts);
  const smart = single(opts.smart, "smart", opts);
  return {
    stream: (req: LlmRequest, onText: (delta: string, full: string) => void): Promise<LlmResult> =>
      (req.tier === "fast" ? fast : smart).stream(req, onText),
    json: <T>(req: LlmRequest, schema: z.ZodType<T>): Promise<T> => (req.tier === "fast" ? fast : smart).json(req, schema),
  };
}

/**
 * Model ids the provider offers to this key, from its `/models` endpoint. Returns an empty list
 * when the provider cannot be asked (no key yet, server down, Anthropic).
 */
export async function listModels(tier: TierSettings, signal?: AbortSignal): Promise<string[]> {
  const provider = LLM_PROVIDERS[tier.provider];
  const baseUrl = trimUrl(tier.baseUrl) || provider?.baseUrl;
  if (!provider || provider.api !== "openai" || !baseUrl || (provider.needsKey && !tier.apiKey)) return [];
  try {
    const res = await fetch(`${baseUrl}/models`, { headers: tier.apiKey ? { Authorization: `Bearer ${tier.apiKey}` } : {}, signal });
    if (!res.ok) return [];
    const body = (await res.json()) as { data?: { id?: string }[] };
    return (body.data ?? []).map((m) => (m.id ?? "").replace(/^models\//, "")).filter(Boolean).sort();
  } catch {
    return [];
  }
}
