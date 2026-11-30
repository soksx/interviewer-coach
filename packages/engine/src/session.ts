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
import { parseReportTemplate } from "./template.ts";
import { clock, overlap, similarity, wordCount } from "./text.ts";
import {
  type AudioSourceId,
  type Participant,
  type Role,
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
/** The candidate's voice leaking into your microphone arrives within this long of the call's copy. */
const ECHO_WINDOW_MS = 6000;
/** How alike a mic line and a call line must be to count as echo (relative to the longer one). */
const ECHO_SIMILARITY = 0.6;
/** A new voice that starts within this long of another voice stopping is probably the same person, split. */
const SPLIT_GAP_MS = 2500;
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
  /** Names and roles known in advance (evals, or a panel you set up before the call). */
  participants?: { source: AudioSourceId; voice?: number; name: string; role: Role }[];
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

  /** Every voice heard, by participant id. */
  readonly participants = new Map<string, Participant>();
  /** Words of the utterance in progress, by participant id. */
  private pending = new Map<string, string>();
  /** The last voice heard on each source, for end-of-turn signals that carry no speaker. */
  private lastWho = new Map<AudioSourceId, string>();
  /** When each participant was last heard (ms since start). */
  private lastHeardAt = new Map<string, number>();
  /** The latest interim words per participant, for echo checks. */
  private partials = new Map<string, string>();
  /** Voice ids merged into another participant. */
  private aliases = new Map<string, string>();
  /** Your words that ended while someone on the call was still talking: echo or not is decided when they finish. */
  private heldMic: string | null = null;
  /** The candidate's answer to the last interviewer turn, across pauses. */
  private answer = "";
  private questionEndedAt: number | null = null;
  private lastQuestionWasQuestion = false;
  private firstWordsAt: number | null = null;
  /** Insights in flight, so `idle()` can wait for them (evals, tests). */
  private inFlight = new Set<Promise<unknown>>();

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

  // ---- voices and roles ----------------------------------------------------------

  /**
   * The participant for a voice, created on first hearing with a default role. Your microphone is
   * one person, you: voice numbers on it are ignored, so your voice can never split in two. On the
   * call, the first voice is the candidate and any other voice is unassigned until you say who it
   * is (a co-interviewer, an observer), or that it is someone already known (see `mergeParticipant`).
   */
  participant(source: AudioSourceId, voice = 0, sample = ""): Participant {
    if (source === "mic") voice = 0;
    let id = `${source}:${voice}`;
    while (this.aliases.has(id)) id = this.aliases.get(id)!;
    let p = this.participants.get(id);
    if (!p) {
      const preset = this.options.participants?.find((x) => x.source === source && (x.voice ?? 0) === voice);
      const role: Role = preset?.role ?? (voice === 0 ? (source === "mic" ? "interviewer" : "candidate") : "unassigned");
      const name = preset?.name ?? (voice === 0 ? (source === "mic" ? "You" : "Candidate") : `Voice ${voice + 1}`);
      p = { id, source, voice, name, role, sample: sample.slice(0, 120), confirmed: !!preset };
      if (!preset && role === "unassigned") p.suggestion = this.splitOf(source, id);
      this.participants.set(id, p);
      this.emit({ type: "participant", participant: { ...p }, isNew: true });
    }
    return p;
  }

  /** A known voice that was talking until just now on the same source: the new voice is probably them, split. */
  private splitOf(source: AudioSourceId, newId: string): string | undefined {
    const last = this.lastWho.get(source);
    if (!last || last === newId) return undefined;
    const heard = this.lastHeardAt.get(last);
    return heard !== undefined && this.now() - heard <= SPLIT_GAP_MS ? last : undefined;
  }

  /**
   * When a new voice's first line is done and there was no split to point at, guess from what it
   * said: a question suggests the one interviewer already known on the call; anything else, no guess.
   */
  private suggestFromRole(p: Participant, utterance: string): void {
    if (p.role !== "unassigned" || p.suggestion || p.confirmed) return;
    if (!isQuestionLike(utterance, this.lang)) return;
    const known = [...this.participants.values()].filter((x) => x.source === p.source && x.id !== p.id && !x.mergedInto && x.role === "interviewer");
    if (known.length !== 1) return;
    p.suggestion = known[0]!.id;
    this.emit({ type: "participant", participant: { ...p }, isNew: false });
  }

  /**
   * One person had two voice numbers: everything said as `from` becomes `into`'s, and that voice
   * number keeps going to `into` from now on. Earlier turns follow, as with a role change.
   */
  mergeParticipant(from: string, into: string): void {
    const a = this.participants.get(from);
    const b = this.participants.get(into);
    if (!a || !b || from === into || a.mergedInto || b.mergedInto) return;
    this.aliases.set(from, into);
    for (const [alias, target] of this.aliases) if (target === from) this.aliases.set(alias, into);
    for (const p of this.participants.values()) if (p.suggestion === from) p.suggestion = undefined;
    const pending = this.pending.get(from);
    if (pending) {
      this.pending.set(into, `${this.pending.get(into) ?? ""} ${pending}`.trim());
      this.pending.delete(from);
    }
    for (const [source, who] of this.lastWho) if (who === from) this.lastWho.set(source, into);
    a.mergedInto = into;
    a.suggestion = undefined;
    this.emit({ type: "participant", participant: { ...a }, isNew: false });
    for (const turn of this.turns) {
      if (turn.who !== from) continue;
      turn.who = into;
      turn.speaker = b.role;
      if (b.role === "interviewer") this.plan.interviewerSaid(turn.text, turn.at);
    }
    this.emit({ type: "turns", turns: [...this.turns] });
    this.emitPlan();
  }

  /**
   * Names a voice or changes its role. Earlier turns follow: a voice that turns out to be an
   * interviewer has its questions ticked off in the plan, and the transcript is relabelled.
   */
  setParticipant(id: string, patch: { name?: string; role?: Role }): void {
    const p = this.participants.get(id);
    if (!p) return;
    const roleChanged = patch.role !== undefined && patch.role !== p.role;
    Object.assign(p, patch, { confirmed: true, suggestion: undefined });
    this.emit({ type: "participant", participant: { ...p }, isNew: false });
    if (!roleChanged) return;
    for (const turn of this.turns) {
      if (turn.who !== id) continue;
      turn.speaker = p.role;
      if (p.role === "interviewer") this.plan.interviewerSaid(turn.text, turn.at);
    }
    this.emit({ type: "turns", turns: [...this.turns] });
    this.emitPlan();
  }

  private pushTurn(p: Participant, text: string): Turn {
    const turn: Turn = { speaker: p.role, who: p.id, text, at: this.now(), sectionId: this.plan.currentSection };
    this.turns.push(turn);
    this.emit({ type: "transcript", who: p.id, speaker: p.role, text, final: true });
    this.emit({ type: "turn", turn });
    return turn;
  }

  // ---- what is heard ----------------------------------------------------------------

  /** Interim words from a source; `voice` is the diarized speaker, when known. */
  heardPartial(source: AudioSourceId, text: string, voice?: number): void {
    const p = this.participant(source, voice ?? 0, text);
    this.lastWho.set(source, p.id);
    this.lastHeardAt.set(p.id, this.now());
    this.partials.set(p.id, text);
    if (p.role === "candidate" && text.trim() && this.firstWordsAt === null) this.firstWordsAt = this.now();
    this.emit({ type: "transcript", who: p.id, speaker: p.role, text: `${this.pending.get(p.id) ?? ""} ${text}`.trim(), final: false });
  }

  /**
   * Final words from a source. `endOfTurn` closes the utterance. A final with no voice (an
   * end-of-turn marker) belongs to whoever was speaking last on that source.
   */
  heardFinal(source: AudioSourceId, text: string, endOfTurn: boolean, voice?: number): void {
    const resolved = voice !== undefined || text ? this.participant(source, voice ?? 0, text).id : (this.lastWho.get(source) ?? `${source}:0`);
    const who = this.aliases.get(resolved) ?? resolved;
    if (text) this.lastHeardAt.set(who, this.now());
    // Someone else started talking on this source: the previous speaker's utterance is over.
    const previous = this.lastWho.get(source);
    if (previous && previous !== who && this.pending.get(previous)) this.flush(previous);
    this.lastWho.set(source, who);
    const p = this.participants.get(who) ?? this.participant(source, 0, text);
    if (p.role === "candidate" && text && this.firstWordsAt === null) this.firstWordsAt = this.now();
    if (text) this.pending.set(who, `${this.pending.get(who) ?? ""} ${text}`.trim());
    if (endOfTurn) this.flush(who);
  }

  private flush(who: string): void {
    const utterance = this.pending.get(who);
    this.pending.delete(who);
    this.partials.delete(who);
    const p = this.participants.get(who);
    if (!utterance || !p) return;
    if (p.source === "mic") {
      if (this.isEcho(utterance)) return;
      // The call's copy of what may be echo is still arriving: wait for it rather than letting a
      // possible echo close the candidate's answer.
      if (this.callSpeaking()) {
        this.heldMic = [this.heldMic, utterance].filter(Boolean).join(" ");
        return;
      }
    }
    this.commit(p, utterance);
    if (p.source === "call" && this.heldMic !== null && !this.callSpeaking()) {
      const held = this.heldMic;
      this.heldMic = null;
      if (!this.isEcho(held)) this.commit(this.participant("mic"), held);
    }
  }

  /** Someone on the call has words in progress, heard within the last moments. */
  private callSpeaking(): boolean {
    const now = this.now();
    return [...this.participants.values()].some(
      (p) => p.source === "call" && (this.pending.get(p.id) || this.partials.get(p.id)) && now - (this.lastHeardAt.get(p.id) ?? -Infinity) <= 3000,
    );
  }

  /** Adds a finished utterance to the interview, and lets it drive the plan or the insights. */
  private commit(p: Participant, utterance: string): void {
    if (p.source === "call") this.dropEchoesOf(utterance);
    if (p.role === "unassigned") this.suggestFromRole(p, utterance);
    if (p.role === "interviewer") {
      this.closeAnswer();
      const turn = this.pushTurn(p, utterance);
      this.plan.interviewerSaid(utterance, turn.at);
      this.questionEndedAt = turn.at;
      this.lastQuestionWasQuestion = isQuestionLike(utterance, this.lang);
      this.emitPlan();
      return;
    }
    this.pushTurn(p, utterance);
    if (p.role !== "candidate") return;
    this.answer = `${this.answer} ${utterance}`.trim();
    if (wordCount(this.answer) < ANSWER_MIN_WORDS) return;
    // The candidate may only be pausing: comment once they have been quiet for a moment.
    clearTimeout(this.insightTimer);
    const debounce = this.options.insightDebounceMs ?? INSIGHT_DEBOUNCE_MS;
    const answer = this.answer;
    this.insightTimer = setTimeout(() => this.track(this.comment(answer)), debounce);
  }

  // ---- echo: the call leaking into your microphone ---------------------------------------

  /** Whether a line heard on your microphone is the call's audio coming back through your speakers. */
  private isEcho(utterance: string): boolean {
    const now = this.now();
    const recent = [
      ...this.turns.filter((t) => this.participants.get(t.who)?.source === "call" && now - t.at <= ECHO_WINDOW_MS).map((t) => t.text),
      ...[...this.pending].filter(([id]) => id.startsWith("call:")).map(([, text]) => text),
      ...[...this.partials].filter(([id]) => id.startsWith("call:")).map(([, text]) => text),
    ];
    return recent.some((text) => similarity(utterance, text, this.lang) >= ECHO_SIMILARITY);
  }

  /** The call's copy arrived after the echo: take the echo back out of the transcript. */
  private dropEchoesOf(utterance: string): void {
    const now = this.now();
    const echoes = this.turns.filter(
      (t) => this.participants.get(t.who)?.source === "mic" && now - t.at <= ECHO_WINDOW_MS && similarity(t.text, utterance, this.lang) >= ECHO_SIMILARITY,
    );
    if (!echoes.length) return;
    for (const e of echoes) this.turns.splice(this.turns.indexOf(e), 1);
    this.emit({ type: "turns", turns: [...this.turns] });
  }

  // Shorthands for a single voice per side (no diarization).
  interviewerPartial(text: string): void {
    this.heardPartial("mic", text);
  }
  interviewerFinal(text: string, endOfTurn: boolean): void {
    this.heardFinal("mic", text, endOfTurn);
  }
  candidatePartial(text: string): void {
    this.heardPartial("call", text);
  }
  candidateFinal(text: string, endOfTurn: boolean): void {
    this.heardFinal("call", text, endOfTurn);
  }

  private track(p: Promise<unknown>): void {
    this.inFlight.add(p);
    void p.finally(() => this.inFlight.delete(p));
  }

  /** Resolves once every scheduled insight has finished. */
  async idle(): Promise<void> {
    const debounce = this.options.insightDebounceMs ?? INSIGHT_DEBOUNCE_MS;
    await new Promise((r) => setTimeout(r, debounce + 1));
    while (this.inFlight.size) await Promise.all([...this.inFlight]);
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
${renderTranscript(this.turns, 12, this.participants)}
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
${renderTranscript(this.turns, Infinity, this.participants) || "(empty)"}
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

  /** Drafts the report; `template` is a report template's source, for its extra sections. */
  async report(template?: string, signal?: AbortSignal): Promise<Report> {
    const sections = template ? parseReportTemplate(template).sections : [];
    const asked = sections.length
      ? `\n\n<template_sections>\n${sections.map((x) => `- ${x.id} (${x.title}): ${x.instructions}`).join("\n")}\n</template_sections>`
      : "";
    return this.llm.json(
      { tier: "smart", system: REPORT_SYSTEM, context: this.context(), user: this.reportInput() + asked, maxTokens: 16000, signal },
      ReportSchema,
    );
  }

  /**
   * Forgets everything that was said and shown. The report is the only thing an interview
   * leaves behind; after this it can no longer be redrafted.
   */
  forget(): void {
    this.stop();
    this.turns.length = 0;
    this.screens.length = 0;
    this.notes.length = 0;
    this.code.clear();
    this.pending.clear();
    this.answer = "";
  }

  stop(): void {
    clearTimeout(this.insightTimer);
    this.insightAbort?.abort();
    this.screenAbort?.abort();
  }
}
