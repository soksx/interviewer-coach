import { de } from "./de.ts";
import { en } from "./en.ts";
import { es } from "./es.ts";
import { fr } from "./fr.ts";
import { pt } from "./pt.ts";
import type { LanguagePack } from "./types.ts";

export type { LanguagePack } from "./types.ts";

/** Registered languages, in the order they appear in the UI. */
export const LANGUAGES: LanguagePack[] = [en, es, fr, de, pt];

/** Setting value meaning "follow whatever language is spoken". */
export const AUTO_LANGUAGE = "auto";

/** Lowercase, remove accents and straighten apostrophes, so "Cuéntame" and "cuentame" compare equal. */
export function fold(text: string): string {
  return text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/[\u2018\u2019]/g, "'");
}

const START = "(?<![a-z0-9])";
const END = "(?![a-z0-9])";
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const anyOf = (sources: string[]) => (sources.length ? sources.join("|") : "(?!)");

/** A language (or the union of all of them, for "auto") compiled into matchers. */
export interface Language {
  /** Pack code, or "auto". */
  code: string;
  /** English name for prompts; null in auto mode. */
  name: string | null;
  /** Matches when folded text starts with a question opener. */
  opener: RegExp;
  /** Splits folded text into clauses at punctuation and filler words. */
  clauseSplit: RegExp;
  stopwords: Set<string>;
  suffix: RegExp;
  cues: { code: RegExp; design: RegExp; behavioral: RegExp };
}

function compile(code: string, name: string | null, packs: LanguagePack[]): Language {
  const all = <T>(pick: (p: LanguagePack) => T[]) => [...new Set(packs.flatMap(pick))];
  // Longest first, so "por que" wins over "por".
  const words = (items: string[]) => anyOf(items.map((i) => escape(fold(i))).sort((a, b) => b.length - a.length));
  const cue = (pick: (p: LanguagePack) => string[]) => new RegExp(`${START}(?:${anyOf(all(pick))})${END}`);
  return {
    code,
    name,
    opener: new RegExp(`^(?:${words(all((p) => p.openers))})${END}`),
    clauseSplit: new RegExp(`[.,;:!]\\s+|${START}(?:${words(all((p) => p.preambles))})${END}[, ]*`),
    stopwords: new Set(all((p) => p.stopwords).map(fold)),
    suffix: new RegExp(`(?:${words(all((p) => p.suffixes))})$`),
    cues: { code: cue((p) => p.cues.code), design: cue((p) => p.cues.design), behavioral: cue((p) => p.cues.behavioral) },
  };
}

const compiled = new Map<string, Language>();

/**
 * Resolves a language setting ("en", "es", ..., or "auto") to its matchers. "auto" and unknown
 * codes use every registered language at once, which suits interviews that switch languages.
 */
export function resolveLanguage(code: string = AUTO_LANGUAGE): Language {
  const pack = LANGUAGES.find((p) => p.code === code);
  const key = pack ? pack.code : AUTO_LANGUAGE;
  let lang = compiled.get(key);
  if (!lang) {
    // In auto mode only the English suffixes are stripped: unioned suffix lists over-stem.
    lang = pack ? compile(pack.code, pack.name, [pack]) : { ...compile(AUTO_LANGUAGE, null, LANGUAGES), suffix: compile("en", null, [en]).suffix };
    compiled.set(key, lang);
  }
  return lang;
}
