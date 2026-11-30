import { deepgramFlux } from "./deepgram-flux.ts";
import { deepgram } from "./deepgram.ts";
import { AUTO_LANGUAGE, resolveLanguage } from "../lang/index.ts";
import type { SttProvider } from "./types.ts";

export * from "./types.ts";
export { deepgram, deepgramFlux };
export { dominantSpeaker } from "./deepgram.ts";

export const STT_PROVIDERS: Record<string, SttProvider> = {
  [deepgram.id]: deepgram,
  [deepgramFlux.id]: deepgramFlux,
};

export const DEFAULT_STT = deepgram.id;

/** Maps the interview language setting to the code speech-to-text expects ("multi" when following the speaker). */
export function sttLanguage(setting: string): string {
  const code = resolveLanguage(setting).code;
  return code === AUTO_LANGUAGE ? "multi" : code;
}
