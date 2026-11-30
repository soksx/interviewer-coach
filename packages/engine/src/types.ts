import { z } from "zod";

/**
 * What a voice is in the interview. Interviewers' questions drive the plan; the candidate's
 * answers drive insights and the report; observers (a shadowing colleague) are transcribed only.
 * A voice nobody has identified yet is "unassigned" and treated like an observer until it is.
 */
export type Role = "interviewer" | "candidate" | "observer" | "unassigned";
/** @deprecated Use Role. */
export type Speaker = Role;
export type QuestionKind = "behavioral" | "technical" | "code" | "design";

/** Where a voice is heard: your microphone, or the call's audio. */
export type AudioSourceId = "mic" | "call";

/** One voice in the interview, as told apart by speech-to-text, with the name and role you gave it. */
export interface Participant {
  /** "<source>:<voice>", e.g. "call:1". */
  id: string;
  source: AudioSourceId;
  /** Diarized speaker index within the source's stream. */
  voice: number;
  name: string;
  role: Role;
  /** The first thing this voice said, to help recognise it. */
  sample: string;
  /** The role and name were set by hand (or by the defaults, when false). */
  confirmed: boolean;
  /**
   * For a new voice on the call: the participant it is probably the same person as (speech-to-text
   * sometimes gives one person a second voice number). A guess for you to confirm, never applied.
   */
  suggestion?: string;
  /** This voice was merged into another participant; its audio and turns now belong to them. */
  mergedInto?: string;
}

export interface Turn {
  speaker: Role;
  /** Participant id. */
  who: string;
  text: string;
  /** ms since the interview started. */
  at: number;
  /** Section of the guide the interview was in when this was said. */
  sectionId?: string;
}

export interface Timing {
  /** ms from request start to first streamed text. */
  ttftMs: number;
  totalMs: number;
  model: string;
}

// ---- candidate brief (from CV / job offer, optional) -----------------------------

/** What the coach knows about the candidate before the call, extracted from their CV. */
export const CandidateBriefSchema = z.object({
  name: z.string(),
  headline: z.string(),
  /** Claims in the CV worth verifying, each with a question that would test it. */
  claims: z.array(z.object({ claim: z.string(), probe: z.string() })),
  /** Areas the guide needs that the CV does not evidence. */
  gaps: z.array(z.string()),
  /** Proper nouns and jargon worth boosting in speech recognition. */
  keyterms: z.array(z.string()),
});
export type CandidateBrief = z.infer<typeof CandidateBriefSchema>;

// ---- what is on the shared screen ----------------------------------------------

export const ScreenObservationSchema = z.object({
  /** False when no shared screen is visible (only video tiles, the meeting lobby, another app). */
  shared: z.boolean(),
  kind: z.enum(["none", "code", "diagram", "document", "browser", "other"]),
  /** At most 8 words naming what is shown; repeated unchanged while the same thing stays on screen. */
  title: z.string(),
  /** One sentence: what the candidate is doing on the shared screen. */
  activity: z.string(),
  /** For "code": the language and every code line that is legible, verbatim. Empty otherwise. */
  code: z.object({ language: z.string(), text: z.string() }),
  /** For "diagram": the boxes and the arrows between them. Empty otherwise. */
  diagram: z.object({
    nodes: z.array(z.string()),
    edges: z.array(z.object({ from: z.string(), to: z.string(), label: z.string() })),
  }),
  /**
   * Things on the shared screen that matter for interview integrity: an AI assistant or chat
   * window, a second editor with a finished solution, a tab with the exercise's answer. Empty
   * when nothing like that is visible.
   */
  integrity: z.array(z.string()),
});
export type ScreenObservation = z.infer<typeof ScreenObservationSchema>;

// ---- live insight after each candidate answer --------------------------------------

export interface Evidence {
  /** Competency id from the guide. */
  competency: string;
  polarity: "+" | "-";
  text: string;
  /** ms since start; set by the session. */
  at: number;
}

export interface Insight {
  /** One line: what the candidate just said or showed. */
  summary: string;
  evidence: Omit<Evidence, "at">[];
  /** The best next question to ask. */
  ask: string;
  /** Why that question, for the interviewer only. */
  why: string;
  /** An integrity concern grounded in what was just said or shown, if any. */
  flag: string;
  /** The model judged there was nothing worth commenting on. */
  skip: boolean;
}

// ---- integrity -----------------------------------------------------------------

export type SignalSource = "timing" | "code" | "screen" | "conversation";
export type SignalSeverity = "info" | "watch" | "strong";

/**
 * Something that might indicate outside help. Never a verdict: each one says what was observed
 * and how to check it live.
 */
export interface IntegritySignal {
  id: string;
  at: number;
  source: SignalSource;
  severity: SignalSeverity;
  /** What was observed, in one sentence. */
  detail: string;
  /** A way to verify it during the interview. */
  verify?: string;
}

// ---- events --------------------------------------------------------------------

export type CoachEvent =
  | { type: "transcript"; who: string; speaker: Role; text: string; final: boolean }
  | { type: "turn"; turn: Turn }
  | { type: "participant"; participant: Participant; isNew: boolean }
  /** Earlier turns changed role because a voice was reassigned. */
  | { type: "turns"; turns: Turn[] }
  | { type: "plan"; plan: import("./plan.ts").PlanState }
  | { type: "insight"; id: string; raw: string; insight: Insight; done: boolean; timing?: Timing }
  | { type: "screen"; observation: ScreenObservation; at: number; isNew: boolean }
  | { type: "code"; snapshot: import("./code.ts").CodeSnapshot }
  | { type: "signal"; signal: IntegritySignal }
  | { type: "error"; scope: string; message: string };
