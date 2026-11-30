import { CodeTracker } from "./code.ts";
import { isQuestionLike } from "./detect.ts";
import { renderGuide, type Guide } from "./guide.ts";
import { IntegrityMonitor } from "./integrity.ts";
import { resolveLanguage, type Language } from "./lang/index.ts";
import { describeLlmError, isAbort, type ImageInput, type LLM } from "./llm.ts";
import { parseInsight } from "./parse.ts";
import { PlanTracker, renderPlanState } from "./plan.ts";
import { BRIEF_SYSTEM, INSIGHT_SYSTEM, REPORT_SYSTEM, SCREEN_SYSTEM, interviewLanguage, renderBrief, renderTranscript } from "./prompts.ts";
import { ReportSchema, renderSignals, type Report } from "./report.ts";
import { clock, overlap, wordCount } from "./text.ts";
import {
  CandidateBriefSchema,
  ScreenObservationSchema,
  type CandidateBrief,
  type CoachEvent,
  type IntegritySignal,
  type ScreenObservation,
  type Turn,
} from "./types.ts";

/** A candidate answer shorter than this is chatter ("yes", "sure, one second"). */
const ANSWER_MIN_WORDS = 12;
/** Wait this long after the candidate stops before commenting, in case they go on. */
const INSIGHT_DEBOUNCE_MS = 1200;
/** The same integrity item on screen is reported again only after this long. */
const SCREEN_SIGNAL_REPEAT_MS = 120_000;

export interface SessionOptions {
  /** Interview language code ("en", "es", ...) or "auto"; defaults to the guide's. */
  language?: string;
  /** Language of everything only the interviewer reads: insights and the report (English name, e.g. "Spanish"). Defaults to English. */
  notesLanguage?: string;
  /** Milliseconds clock; injectable for tests. */
  now?: () => number;
  /** Debounce before an insight; tests set 0. */
  insightDebounceMs?: number;
}

export async function extractBrief(llm: LLM, guide: Guide, cv: string, jobOffer: string, signal?: AbortSignal): Promise<CandidateBrief> {
  return llm.json(
    {
      tier: "smart",
      system: BRIEF_SYSTEM,
      user: `${renderGuide(guide)}\n\n<cv>\n${cv.trim() || "(not provided)"}\n</cv>\n\n<job_offer>\n${jobOffer.trim() || "(not provided)"}\n</job_offer>`,
      maxTokens: 6000,
      effort: "low",
      signal,
    },
    CandidateBriefSchema,
  );
}

/**
 * One live interview, seen from the interviewer's side. Feed it both sides of the conversation
 * and screenshots of the candidate's shared screen; it keeps the timeline, follows the guide,
 * comments on each answer with the next question to ask, collects integrity signals, and writes
 * the scorecard report at the end.
 */
export class InterviewSession {
  brief: CandidateBrief | null = null;
  readonly plan: PlanTracker;
  readonly turns: Turn[] = [];
  readonly signals: IntegritySignal[] = [];
  readonly screens: { at: number; observation: ScreenObservation }[] = [];
  readonly notes: { at: number; text: string }[] = [];
  readonly code = new CodeTracker();

  private integrity = new IntegrityMonitor();
  private lang: Language;
  private clockFn: () => number;
  private startedAt: number | null = null;
  private nextId = 1;

  private pendingInterviewer = "";
  private pendingCandidate = "";
  /** The candidate's answer to the last interviewer turn, across pauses. */
  private answer = "";
  private questionEndedAt: number | null = null;
  private lastQuestionWasQuestion = false;
  private firstWordsAt: number | null = null;

  private insightAbort?: AbortController;
  private insightTimer?: ReturnType<typeof setTimeout>;
  private screenAbort?: AbortController;
  private lastScreen: ScreenObservation | null = null;

  constructor(
    private llm: LLM,
    private emit: (e: CoachEvent) => void,
    readonly guide: Guide,
    private options: SessionOptions = {},
  ) {
    this.lang = resolveLanguage(options.language ?? guide.language);
    this.plan = new PlanTracker(guide, this.lang);
    this.clockFn = options.now ?? (() => Date.now());
  }

  get started(): boolean {
    return this.startedAt !== null;
  }

  /** Starts the interview clock. Everything before it is at 0. */
  start(): void {
    this.startedAt ??= this.clockFn();
    this.emitPlan();
  }

  /** ms since the interview started. */
  now(): number {
    return this.startedAt === null ? 0 : this.clockFn() - this.startedAt;
  }

  private id(prefix: string): string {
    return `${prefix}${this.nextId++}`;
  }

  private emitPlan(): void {
    this.emit({ type: "plan", plan: this.plan.state(this.now()) });
  }

  private addSignal(signal: IntegritySignal | null): void {
    if (!signal) return;
    this.signals.push(signal);
    this.emit({ type: "signal", signal });
  }

  private pushTurn(speaker: Turn["speaker"], text: string): Turn {
    const turn: Turn = { speaker, text, at: this.now(), sectionId: this.plan.currentSection };
    this.turns.push(turn);
    this.emit({ type: "transcript", speaker, text, final: true });
    this.emit({ type: "turn", turn });
    return turn;
  }

  // ---- interviewer (your microphone) ------------------------------------------

  interviewerPartial(text: string): void {
    this.emit({ type: "transcript", speaker: "interviewer", text: `${this.pendingInterviewer} ${text}`.trim(), final: false });
  }

  interviewerFinal(text: string, endOfTurn: boolean): void {
    if (text) this.pendingInterviewer = `${this.pendingInterviewer} ${text}`.trim();
    if (!endOfTurn || !this.pendingInterviewer) return;
    const utterance = this.pendingInterviewer;
    this.pendingInterviewer = "";
    this.closeAnswer();
    const turn = this.pushTurn("interviewer", utterance);
    this.plan.interviewerSaid(utterance, turn.at);
    this.questionEndedAt = turn.at;
    this.lastQuestionWasQuestion = isQuestionLike(utterance, this.lang);
    this.emitPlan();
  }

  // ---- candidate (the call's audio) --------------------------------------------

  candidatePartial(text: string): void {
    if (text.trim() && this.firstWordsAt === null) this.firstWordsAt = this.now();
    this.emit({ type: "transcript", speaker: "candidate", text: `${this.pendingCandidate} ${text}`.trim(), final: false });
  }

  candidateFinal(text: string, endOfTurn: boolean): void {
    if (text && this.firstWordsAt === null) this.firstWordsAt = this.now();
    if (text) this.pendingCandidate = `${this.pendingCandidate} ${text}`.trim();
    if (!endOfTurn || !this.pendingCandidate) return;
    const utterance = this.pendingCandidate;
    this.pendingCandidate = "";
    this.pushTurn("candidate", utterance);
    this.answer = `${this.answer} ${utterance}`.trim();
    if (wordCount(this.answer) < ANSWER_MIN_WORDS) return;
    // The candidate may only be pausing: comment once they have been quiet for a moment.
    clearTimeout(this.insightTimer);
    const debounce = this.options.insightDebounceMs ?? INSIGHT_DEBOUNCE_MS;
    const answer = this.answer;
    this.insightTimer = setTimeout(() => void this.comment(answer), debounce);
  }

  /** The interviewer spoke again: the previous answer is complete. */
  private closeAnswer(): void {
    if (this.answer && this.lastQuestionWasQuestion && this.questionEndedAt !== null && this.firstWordsAt !== null) {
      this.addSignal(
        this.integrity.answer({ pauseMs: this.firstWordsAt - this.questionEndedAt, words: wordCount(this.answer), at: this.questionEndedAt }),
      );
    }
    this.answer = "";
    this.firstWordsAt = null;
  }

  // ---- live insight (fast tier) ----------------------------------------------------

  private context(): string {
    return `${renderGuide(this.guide)}\n\n${renderBrief(this.brief)}\n\n${interviewLanguage(this.lang)}\nNotes language (SUMMARY, evidence, WHY, FLAG): ${this.options.notesLanguage ?? "English"}.`;
  }

  /** Comments on the candidate's answer and suggests the next question. Also callable manually. */
  async comment(answer = this.answer): Promise<void> {
    if (!answer.trim()) return;
    this.insightAbort?.abort();
    const abort = (this.insightAbort = new AbortController());
    const id = this.id("i");
    const at = this.now();
    const screen = this.lastScreen?.shared ? `<shared_screen>\n${this.lastScreen.kind}: ${this.lastScreen.title}. ${this.lastScreen.activity}\n</shared_screen>\n\n` : "";
    const user = `${renderPlanState(this.plan.state(at), clock)}

${screen}<recent_conversation>
${renderTranscript(this.turns, 12)}
</recent_conversation>

<candidate_answer>
${answer}
</candidate_answer>`;
    try {
      const res = await this.llm.stream(
        { tier: "fast", system: INSIGHT_SYSTEM, context: this.context(), user, maxTokens: 450, signal: abort.signal },
        (_d, full) => this.emit({ type: "insight", id, raw: full, insight: parseInsight(full), done: false }),
      );
      const insight = parseInsight(res.text);
      this.emit({ type: "insight", id, raw: res.text, insight, done: true, timing: res.timing });
      if (insight.skip) return;
      for (const e of insight.evidence) this.plan.addEvidence({ ...e, at });
      if (insight.flag) this.addSignal(this.integrity.conversation(at, insight.flag));
      this.emitPlan();
    } catch (err) {
      if (!isAbort(err)) this.emit({ type: "error", scope: "insight", message: describeLlmError(err) });
    }
  }

  // ---- shared screen (fast tier, vision) -------------------------------------------

  /** Reads a screenshot of the meeting window and records what the candidate is sharing. */
  async observeScreen(image: ImageInput): Promise<ScreenObservation | null> {
    this.screenAbort?.abort();
    const abort = (this.screenAbort = new AbortController());
    const at = this.now();
    try {
      const observation = await this.llm.json(
        {
          tier: "fast",
          system: SCREEN_SYSTEM,
          user: `Previous title: ${this.lastScreen?.title || "(none)"}\nAllowed tools in this interview: ${this.guide.integrity.allowed.join(", ") || "(not specified)"}`,
          images: [image],
          maxTokens: 3000,
          signal: abort.signal,
        },
        ScreenObservationSchema,
      );
      this.recordScreen(at, observation);
      return observation;
    } catch (err) {
      if (!isAbort(err)) this.emit({ type: "error", scope: "screen", message: describeLlmError(err) });
      return null;
    }
  }

  /** Records an observation of the shared screen (from `observeScreen`, or replayed). */
  recordScreen(at: number, observation: ScreenObservation): void {
    if (!observation.shared || observation.kind === "none") {
      this.emit({ type: "screen", observation, at, isNew: false });
      return;
    }
    const previous = this.lastScreen;
    const isNew = !previous || previous.kind !== observation.kind || overlap(previous.title, observation.title, this.lang) < 0.5;
    this.lastScreen = observation;
    this.screens.push({ at, observation });
    this.emit({ type: "screen", observation, at, isNew });

    if (observation.kind === "code" && observation.code.text.trim()) {
      const snapshot = this.code.observe(at, observation.title, observation.code.language, observation.code.text);
      if (snapshot) {
        this.emit({ type: "code", snapshot });
        this.addSignal(this.integrity.code(snapshot));
      }
    }
    if (isNew && (observation.kind === "code" || observation.kind === "diagram")) {
      this.plan.exerciseShown(observation.kind === "code" ? "code" : "design", at);
      this.emitPlan();
    }
    const fresh = observation.integrity.filter(
      (item) => !this.signals.some((s) => s.source === "screen" && at - s.at < SCREEN_SIGNAL_REPEAT_MS && overlap(s.detail, item, this.lang) >= 0.6),
    );
    for (const signal of this.integrity.screen(at, fresh)) this.addSignal(signal);
  }

  // ---- interviewer actions --------------------------------------------------------

  /** A note typed by the interviewer; first-hand evidence for the report. */
  note(text: string): void {
    if (text.trim()) this.notes.push({ at: this.now(), text: text.trim() });
  }

  /** Moves the plan to a section by hand. */
  moveTo(sectionId: string): void {
    this.plan.moveTo(sectionId, this.now());
    this.emitPlan();
  }

  /** Marks a planned question as asked by hand. */
  markAsked(questionId: string): void {
    this.plan.markAsked(questionId, this.now());
    this.emitPlan();
  }

  /** Refreshes elapsed times; call on a timer. */
  tick(): void {
    if (this.started) this.emitPlan();
  }

  // ---- report (smart tier) ---------------------------------------------------------

  /** Everything the report is written from, as the model reads it. */
  reportInput(): string {
    const screens: string[] = [];
    for (const { at, observation: o } of this.screens) {
      const line = `${o.kind}: ${o.title}. ${o.activity}`;
      if (screens.at(-1)?.endsWith(line)) continue;
      screens.push(`[${clock(at)}] ${line}`);
    }
    const code = this.code
      .latest()
      .map((s) => `### ${s.title} (${s.language}, last seen ${clock(s.at)})\n\`\`\`\n${s.text}\n\`\`\``)
      .join("\n\n");
    const growth = this.code.snapshots.map((s) => `[${clock(s.at)}] ${s.title}: +${s.added} -${s.removed} lines`).join("\n");
    const evidence = this.plan.evidence.map((e) => `- [${clock(e.at)}] ${e.polarity}${e.competency}: ${e.text}`).join("\n");
    const notes = this.notes.map((n) => `- [${clock(n.at)}] ${n.text}`).join("\n");
    const plan = this.plan.state(this.now());
    const coverage = plan.sections
      .map((s) => `- ${s.id} (${clock(s.spentMs)} of ${clock(s.plannedMs)}): ${s.questions.map((q) => `${q.id} ${q.askedAt === null ? "not asked" : `asked ${clock(q.askedAt)}`}`).join(", ") || "no planned questions"}`)
      .join("\n");
    return `<transcript>
${renderTranscript(this.turns) || "(empty)"}
</transcript>

<shared_screen_timeline>
${screens.join("\n") || "(nothing shared)"}
</shared_screen_timeline>

<code_as_left>
${code || "(no code seen)"}
</code_as_left>

<code_growth>
${growth || "(none)"}
</code_growth>

<live_evidence>
${evidence || "(none)"}
</live_evidence>

<integrity_signals>
${renderSignals(this.signals)}
</integrity_signals>

<interviewer_notes>
${notes || "(none)"}
</interviewer_notes>

<plan_coverage>
${coverage}
</plan_coverage>

Interview length: ${clock(this.now())}. Report language: ${this.options.notesLanguage ?? "English"}.`;
  }

  async report(signal?: AbortSignal): Promise<Report> {
    return this.llm.json(
      { tier: "smart", system: REPORT_SYSTEM, context: this.context(), user: this.reportInput(), maxTokens: 16000, signal },
      ReportSchema,
    );
  }

  stop(): void {
    clearTimeout(this.insightTimer);
    this.insightAbort?.abort();
    this.screenAbort?.abort();
  }
}
