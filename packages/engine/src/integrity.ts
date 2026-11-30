import { judgePaste, type CodeSnapshot } from "./code.ts";
import type { IntegritySignal } from "./types.ts";

/**
 * Local, zero-latency integrity heuristics. Each produces a signal to check, never a verdict:
 * every one of these also happens to honest candidates.
 */

/** A pause this long before starting to answer a substantive question is worth noting... */
const LONG_PAUSE_MS = 7000;
/** ...when the answer that follows is this long and complete. */
const POLISHED_WORDS = 70;
/** How many long-pause-then-long-answer turns make a pattern. */
const PATTERN_COUNT = 3;

export interface AnswerTiming {
  /** ms from the end of the interviewer's question to the candidate's first words. */
  pauseMs: number;
  words: number;
  at: number;
}

export class IntegrityMonitor {
  private nextId = 1;
  private answers: AnswerTiming[] = [];
  private patternReported = false;

  private signal(s: Omit<IntegritySignal, "id">): IntegritySignal {
    return { id: `s${this.nextId++}`, ...s };
  }

  /** A candidate answer finished. Reports once when long pauses before long answers repeat. */
  answer(timing: AnswerTiming): IntegritySignal | null {
    this.answers.push(timing);
    const suspicious = this.answers.filter((a) => a.pauseMs >= LONG_PAUSE_MS && a.words >= POLISHED_WORDS);
    if (this.patternReported || suspicious.length < PATTERN_COUNT) return null;
    this.patternReported = true;
    const pauses = suspicious.map((a) => Math.round(a.pauseMs / 1000)).join(", ");
    return this.signal({
      at: timing.at,
      source: "timing",
      severity: "watch",
      detail: `${suspicious.length} answers started after long silences (${pauses} s) and then came out long and complete.`,
      verify: "Ask the next question and a quick follow-up back to back, or ask them to think aloud from the start.",
    });
  }

  /** New code on the shared screen. */
  code(s: CodeSnapshot): IntegritySignal | null {
    const p = judgePaste(s);
    if (!p.burst) return null;
    return this.signal({
      at: s.at,
      source: "code",
      severity: "watch",
      detail: `${s.added} lines (${s.addedChars} characters) appeared in "${s.title}" within ${Math.round(s.sincePrevMs / 1000)} s, about ${p.charsPerMinute} characters a minute.`,
      verify: "Ask them to walk through the new block line by line, or to change one part of it without looking anything up.",
    });
  }

  /** Something on the shared screen the screen reader found worth reporting. */
  screen(at: number, items: string[]): IntegritySignal[] {
    return items.map((detail) =>
      this.signal({
        at,
        source: "screen",
        severity: /\b(ai|assistant|chatgpt|claude|copilot|gemini|cursor|perplexity|llm)\b/i.test(detail) ? "strong" : "watch",
        detail: `On the shared screen: ${detail}`,
        verify: "Ask them to share their entire screen, or to close other windows and explain what was open.",
      }),
    );
  }

  /** A concern the live model raised about an answer. */
  conversation(at: number, flag: string): IntegritySignal {
    const [detail, verify] = flag.split(/\s*(?:→|->|Check:|Verify:)\s*/i);
    return this.signal({ at, source: "conversation", severity: "info", detail: detail!.trim(), verify: verify?.trim() || undefined });
  }
}
