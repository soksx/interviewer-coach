import { fold, resolveLanguage, type Language } from "./lang/index.ts";

/** Fold case and accents, drop punctuation, and strip inflection suffixes so "caching" matches "cached". */
export function normalizeToken(word: string, lang: Language = resolveLanguage()): string {
  const w = fold(word).replace(/[^\p{L}\p{N}+#]/gu, "");
  return w.length <= 4 ? w : w.replace(lang.suffix, "");
}

export function tokenize(text: string, lang: Language = resolveLanguage()): string[] {
  return text
    .split(/[\s/-]+/)
    .map((w) => normalizeToken(w, lang))
    .filter((t) => t && !lang.stopwords.has(t));
}

/** Share of the shorter text's distinct words that the other one also has (0 to 1). */
export function overlap(a: string, b: string, lang: Language = resolveLanguage()): number {
  const x = new Set(tokenize(a, lang));
  const y = new Set(tokenize(b, lang));
  const common = [...x].filter((t) => y.has(t)).length;
  return common / Math.max(1, Math.min(x.size, y.size));
}

/** Share of distinct words two texts have in common, relative to the longer one (0 to 1). */
export function similarity(a: string, b: string, lang: Language = resolveLanguage()): number {
  const x = new Set(tokenize(a, lang));
  const y = new Set(tokenize(b, lang));
  const common = [...x].filter((t) => y.has(t)).length;
  return common / Math.max(1, x.size, y.size);
}

export function wordCount(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

/** "mm:ss" for a time in ms since the interview started. */
export function clock(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

/** Splits "plain **bold** plain" into segments for rendering. */
export function splitBold(text: string): { text: string; bold: boolean }[] {
  const out: { text: string; bold: boolean }[] = [];
  // An odd number of "**" means the last bold span is still streaming: treat it as bold.
  text.split("**").forEach((p, i) => {
    if (p) out.push({ text: p, bold: i % 2 === 1 });
  });
  return out;
}
