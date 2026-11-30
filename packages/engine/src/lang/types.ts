/**
 * Everything the engine needs to know about one spoken language.
 * To add a language: create a pack in this folder and register it in `index.ts`.
 *
 * All strings are matched against lowercased text with accents removed, so write them
 * without accents ("como", not "cómo"). Cue entries are regular-expression sources.
 */
export interface LanguagePack {
  /** ISO 639-1 code; also the code sent to speech-to-text. */
  code: string;
  /** English name, used in prompts ("Answer in Spanish"). */
  name: string;
  /** Name shown in the UI, in the language itself. */
  label: string;
  /** Words or phrases a question or request typically starts with. */
  openers: string[];
  /** Filler that can precede a question ("okay, so ..."); clauses are split on these. */
  preambles: string[];
  /** Words ignored when matching what the candidate said against the key words. */
  stopwords: string[];
  /** Suffixes stripped from words longer than 4 letters, so inflections match. */
  suffixes: string[];
  cues: { code: string[]; design: string[]; behavioral: string[] };
}
