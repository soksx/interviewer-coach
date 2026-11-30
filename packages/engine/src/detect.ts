import { fold, resolveLanguage, type Language } from "./lang/index.ts";
import type { QuestionKind } from "./types.ts";

/**
 * Cheap, zero-latency gate that decides whether an interviewer utterance deserves a suggestion.
 * `lang` defaults to every registered language at once.
 */
export function isQuestionLike(utterance: string, lang: Language = resolveLanguage()): boolean {
  const text = fold(utterance).trim().replace(/^[¿¡\s]+/, "");
  if (text.split(/\s+/).filter(Boolean).length < 3) return false;
  if (/[?？]/.test(text)) return true;
  // A question can sit after a preamble ("Okay, great. So tell me about..."): test each clause.
  return text.split(lang.clauseSplit).some((clause) => !!clause && lang.opener.test(clause.trim()));
}

export function classifyQuestion(utterance: string, lang: Language = resolveLanguage()): QuestionKind {
  const text = fold(utterance);
  if (lang.cues.code.test(text)) return "code";
  if (lang.cues.behavioral.test(text)) return "behavioral";
  if (lang.cues.design.test(text)) return "design";
  return "technical";
}
