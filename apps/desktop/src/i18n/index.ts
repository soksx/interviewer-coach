import { useStore } from "../store";
import { en, type MessageKey, type Messages } from "./en";
import { es } from "./es";

export type { MessageKey } from "./en";

/** App languages. To add one: copy `en.ts`, translate it, and register it here. */
/** `english` is the language's English name, given to the models (insights and reports are written in it). */
export const UI_LANGUAGES: { code: string; label: string; english: string; messages: Messages }[] = [
  { code: "en", label: "English", english: "English", messages: en },
  { code: "es", label: "Español", english: "Spanish", messages: es },
];

/** Setting value meaning "use the operating system's language". */
export const SYSTEM_LANGUAGE = "system";

/** The OS display language as reported by the webview, reduced to a supported code (English if unsupported). */
export function systemLanguage(): string {
  for (const tag of navigator.languages?.length ? navigator.languages : [navigator.language]) {
    const code = tag.toLowerCase().split("-")[0];
    if (UI_LANGUAGES.some((l) => l.code === code)) return code!;
  }
  return "en";
}

/** Resolves the "App language" setting to a supported code. Independent of the interview language. */
export function uiLanguageCode(setting: string): string {
  return UI_LANGUAGES.some((l) => l.code === setting) ? setting : systemLanguage();
}

export type Translate = (key: MessageKey, vars?: Record<string, string>) => string;

function translator(code: string): Translate {
  const messages = UI_LANGUAGES.find((l) => l.code === code)?.messages ?? en;
  return (key, vars) => {
    let text: string = messages[key] ?? en[key];
    for (const [name, value] of Object.entries(vars ?? {})) text = text.replaceAll(`{${name}}`, value);
    return text;
  };
}

/** Translate outside React (controllers, native wrappers). */
export const t: Translate = (key, vars) => translator(uiLanguageCode(useStore.getState().config.uiLanguage))(key, vars);

/** Translate inside components; re-renders when the app language changes. */
export function useT(): Translate {
  return translator(uiLanguageCode(useStore((s) => s.config.uiLanguage)));
}
