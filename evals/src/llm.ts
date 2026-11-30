import { createLlm, DEFAULT_PROVIDER, LLM_PROVIDERS, tierReady, type LLM, type TierSettings } from "@coach/engine";

/**
 * The model setup for live suites, from the environment:
 *   COACH_PROVIDER (default anthropic), COACH_FAST_PROVIDER, COACH_SMART_PROVIDER,
 *   COACH_FAST_MODEL, COACH_SMART_MODEL, COACH_BASE_URL (custom provider), plus the provider's key.
 */
export function liveLlm(): { llm: LLM; fast: string; smart: string } {
  const env = process.env;
  const tier = (which: "fast" | "smart"): TierSettings => {
    const provider = env[`COACH_${which.toUpperCase()}_PROVIDER`] ?? env.COACH_PROVIDER ?? DEFAULT_PROVIDER;
    const p = LLM_PROVIDERS[provider];
    if (!p) throw new Error(`Unknown provider ${provider}`);
    return {
      provider,
      model: env[`COACH_${which.toUpperCase()}_MODEL`] ?? p[which],
      apiKey: env[p.keyEnv] ?? env.COACH_API_KEY ?? "",
      baseUrl: env.COACH_BASE_URL,
    };
  };
  const fast = tier("fast");
  const smart = tier("smart");
  for (const t of [fast, smart]) {
    if (!tierReady(t)) throw new Error(`No key for ${t.provider}: set ${LLM_PROVIDERS[t.provider]!.keyEnv} (see .env.example).`);
  }
  return { llm: createLlm({ fast, smart, smartEffort: "medium" }), fast: fast.model ?? "", smart: smart.model ?? "" };
}
