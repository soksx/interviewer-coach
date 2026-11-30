import type { LanguagePack } from "./types.ts";

export const en: LanguagePack = {
  code: "en",
  name: "English",
  label: "English",
  openers: [
    "what", "why", "how", "when", "where", "which", "who", "can you", "could you", "would you", "will you",
    "do you", "did you", "have you", "are you", "is there", "is it", "tell me", "walk me", "talk me", "describe",
    "explain", "give me", "share", "design", "implement", "write", "build", "let's say", "suppose", "imagine",
    "what's", "how's", "given", "talk about", "i'd like you to", "i want you to",
  ],
  preambles: ["so", "and", "ok", "okay", "alright", "now", "well", "great"],
  stopwords: ["the", "a", "an", "of", "to", "and", "or", "in", "on", "for", "with"],
  suffixes: ["ing", "ed", "es", "s"],
  cues: {
    code: [
      "write (a|an|the) (function|method|program|query)", "implement", "code (it|this|that)", "leetcode", "algorithm",
      "time complexity", "big o", "reverse a", "linked list", "binary tree", "array of",
      "given an? (array|string|list|matrix|tree|graph)",
    ],
    design: [
      "design", "architect\\w*", "scal(e|ing|ability|able)", "system for", "high[- ]level", "diagram",
      "how would you build", "data model", "microservices?",
    ],
    behavioral: [
      "tell me about (a time|yourself)", "describe a (time|situation)", "give me an example", "conflict", "disagree\\w*",
      "failure", "failed", "mistake", "proud", "weakness", "strength", "challenge you",
      "why (do you want|are you|this company|us)",
    ],
  },
};
