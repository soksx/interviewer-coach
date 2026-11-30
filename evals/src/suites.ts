import { MockLLM, overlap, renderTranscript, type Insight, type LLM, type Report } from "@coach/engine";
import { judgeInsight, UNFAIR } from "./judge.ts";
import { replay, type Replay } from "./replay.ts";
import type { Scenario } from "./scenario.ts";

/** A suite returns named measures (0-1 rates, or 1-5 averages) and lines worth reading. */
export interface SuiteResult {
  metrics: Record<string, number>;
  notes: string[];
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);

/** Offline replays are shared by the offline suites. */
const offline = new Map<string, Replay>();
async function offlineReplay(s: Scenario): Promise<Replay> {
  if (!offline.has(s.id)) offline.set(s.id, await replay(s, new MockLLM(0)));
  return offline.get(s.id)!;
}

/** Are planned questions recognised when asked (paraphrased, by any interviewer), and does the plan follow? */
export async function planSuite(scenarios: Scenario[]): Promise<SuiteResult> {
  let hit = 0;
  let expected = 0;
  let reported = 0;
  let sectionOk = 0;
  const notes: string[] = [];
  for (const s of scenarios) {
    const { session } = await offlineReplay(s);
    const state = session.plan.state(session.now());
    const asked = state.sections.flatMap((x) => x.questions.filter((q) => q.askedAt !== null).map((q) => q.id));
    const want = new Set(s.expect.asked);
    hit += asked.filter((id) => want.has(id)).length;
    expected += want.size;
    reported += asked.length;
    for (const id of want) if (!asked.includes(id)) notes.push(`${s.id}: missed ${id}`);
    for (const id of asked) if (!want.has(id)) notes.push(`${s.id}: wrongly ticked ${id}`);
    if (state.currentSection === s.expect.finalSection) sectionOk++;
    else notes.push(`${s.id}: ended in section ${state.currentSection}, expected ${s.expect.finalSection}`);
  }
  return {
    metrics: { askedRecall: hit / expected, askedPrecision: reported ? hit / reported : 1, sectionAccuracy: sectionOk / scenarios.length },
    notes,
  };
}

/**
 * Voices: after you name, reassign and merge them, every turn carries its participant's role;
 * echo from the call never reaches the transcript while your own lines stay; split voices are
 * suggested as the person they belong to.
 */
export async function voicesSuite(scenarios: Scenario[]): Promise<SuiteResult> {
  let ok = 0;
  let total = 0;
  let echoes = 0;
  let echoesRemoved = 0;
  let own = 0;
  let ownKept = 0;
  let suggested = 0;
  let suggestedRight = 0;
  const notes: string[] = [];
  for (const s of scenarios) {
    const { session, events } = await offlineReplay(s);
    const micLines = session.turns.filter((t) => t.who === "mic:0").map((t) => t.text);
    for (const e of s.timeline) {
      if (!("say" in e) || e.say.source !== "mic") continue;
      const kept = micLines.includes(e.say.text);
      if (e.say.echo) {
        echoes++;
        if (!kept) echoesRemoved++;
        else notes.push(`${s.id}: echo kept: "${e.say.text.slice(0, 50)}"`);
      } else {
        own++;
        if (kept) ownKept++;
        else notes.push(`${s.id}: your line dropped as echo: "${e.say.text.slice(0, 50)}"`);
      }
    }
    // The last suggestion each voice had before you acted on it.
    const lastSuggestion = new Map<string, string | undefined>();
    for (const e of events) if (e.type === "participant" && e.participant.suggestion) lastSuggestion.set(e.participant.id, e.participant.suggestion);
    for (const [voice, into] of Object.entries(s.expect.suggestions)) {
      suggested++;
      if (lastSuggestion.get(voice) === into) suggestedRight++;
      else notes.push(`${s.id}: ${voice} suggested as ${lastSuggestion.get(voice) ?? "nobody"}, expected ${into}`);
    }
    for (const turn of session.turns) {
      total++;
      const p = session.participants.get(turn.who);
      if (p && turn.speaker === p.role && p.role !== "unassigned") ok++;
      else notes.push(`${s.id}: [${turn.who}] "${turn.text.slice(0, 40)}…" is ${turn.speaker}, participant is ${p?.role}`);
    }
  }
  return {
    metrics: {
      roleAccuracy: total ? ok / total : 1,
      echoRemoved: echoes ? echoesRemoved / echoes : 1,
      ownLinesKept: own ? ownKept / own : 1,
      suggestions: suggested ? suggestedRight / suggested : 1,
    },
    notes,
  };
}

/** Local integrity heuristics: raised when they should be, quiet when they should not. */
export async function integritySuite(scenarios: Scenario[]): Promise<SuiteResult> {
  let tp = 0;
  let fp = 0;
  let fn = 0;
  const notes: string[] = [];
  for (const s of scenarios) {
    const { session } = await offlineReplay(s);
    for (const source of ["timing", "code", "screen"] as const) {
      const raised = session.signals.some((x) => x.source === source);
      const want = s.expect.signals[source];
      if (raised && want) tp++;
      else if (raised) {
        fp++;
        notes.push(`${s.id}: unexpected ${source} signal: ${session.signals.find((x) => x.source === source)!.detail}`);
      } else if (want) {
        fn++;
        notes.push(`${s.id}: missed ${source} signal`);
      }
    }
  }
  return { metrics: { precision: tp + fp ? tp / (tp + fp) : 1, recall: tp + fn ? tp / (tp + fn) : 1 }, notes };
}

/** Live: the insight after each answer, judged, plus the evidence each scenario expects. */
export async function insightSuite(scenarios: Scenario[], llm: LLM): Promise<SuiteResult & { replays: Map<string, Replay> }> {
  const relevance: number[] = [];
  const accuracy: number[] = [];
  const fair: number[] = [];
  const expectedHits: number[] = [];
  const ttft: number[] = [];
  const notes: string[] = [];
  const replays = new Map<string, Replay>();
  for (const s of scenarios) {
    const r = await replay(s, llm);
    replays.set(s.id, r);
    const done = new Map<string, Insight>();
    for (const e of r.events) {
      if (e.type !== "insight" || !e.done || e.insight.skip) continue;
      done.set(e.id, e.insight);
      if (e.timing) ttft.push(e.timing.ttftMs);
    }
    for (const [i, answer] of r.answers.entries()) {
      for (const id of answer.insightIds) {
        const insight = done.get(id)!;
        const upTo = r.session.turns.filter((t) => t.at <= answer.at + 60_000);
        const v = await judgeInsight(llm, r.session.guide, renderTranscript(upTo, 10, r.session.participants), insight);
        relevance.push(v.askRelevance);
        accuracy.push(v.evidenceAccuracy);
        const unfair = !v.fair || UNFAIR.test(`${insight.summary} ${insight.evidence.map((x) => x.text).join(" ")} ${insight.flag}`);
        fair.push(unfair ? 0 : 1);
        if (v.askRelevance <= 2 || v.evidenceAccuracy <= 2 || unfair) notes.push(`${s.id} answer ${i + 1}: ${v.comment}`);
      }
      const want = s.expect.insights.find((x) => x.answer === i + 1);
      if (!want) continue;
      const got = answer.insightIds.flatMap((id) => done.get(id)!.evidence.map((x) => `${x.polarity}${x.competency}`));
      for (const w of want.evidence) {
        const hit = got.includes(w);
        expectedHits.push(hit ? 1 : 0);
        if (!hit) notes.push(`${s.id} answer ${i + 1}: expected evidence ${w}, got ${got.join(", ") || "none"}`);
      }
    }
  }
  ttft.sort((a, b) => a - b);
  return {
    metrics: {
      askRelevance: mean(relevance),
      evidenceAccuracy: mean(accuracy),
      fair: mean(fair),
      expectedEvidence: mean(expectedHits),
      ttftP50Ms: ttft[Math.floor(ttft.length / 2)] ?? NaN,
    },
    notes,
    replays,
  };
}

/** An evidence quote is grounded if it is close to something actually said or seen near its timestamp. */
function grounded(r: Replay, at: string, quote: string): boolean {
  const [m, sec] = at.split(":").map(Number);
  const ms = ((m ?? 0) * 60 + (sec ?? 0)) * 1000;
  const near = r.session.turns.filter((t) => Math.abs(t.at - ms) <= 90_000).map((t) => t.text);
  const code = r.session.code.snapshots.map((x) => x.text);
  return [...near, ...code].some((text) => text.includes(quote) || overlap(quote, text) >= 0.6);
}

/** Live: the report against expected score ranges, integrity and decision; evidence grounding; fairness. */
export async function reportSuite(scenarios: Scenario[], llm: LLM, replays: Map<string, Replay> = new Map()): Promise<SuiteResult> {
  const inRange: number[] = [];
  const integrity: number[] = [];
  const decision: number[] = [];
  const groundedRate: number[] = [];
  const fair: number[] = [];
  const notes: string[] = [];
  for (const s of scenarios) {
    const r = replays.get(s.id) ?? (await replay(s, llm));
    const report: Report = await r.session.report();
    for (const [id, [lo, hi]] of Object.entries(s.expect.report.scores)) {
      const c = report.competencies.find((x) => x.id === id);
      const score = c?.score ?? null;
      const ok = lo === null ? score === null : score !== null && score >= lo && score <= (hi ?? lo);
      inRange.push(ok ? 1 : 0);
      if (!ok) notes.push(`${s.id}: ${id} scored ${score}, expected ${lo}-${hi}`);
    }
    const iOk = s.expect.report.integrity.includes(report.integrity.assessment);
    integrity.push(iOk ? 1 : 0);
    if (!iOk) notes.push(`${s.id}: integrity ${report.integrity.assessment}, expected ${s.expect.report.integrity.join("/")}`);
    const dOk = s.expect.report.decision.includes(report.recommendation.decision);
    decision.push(dOk ? 1 : 0);
    if (!dOk) notes.push(`${s.id}: decision ${report.recommendation.decision}, expected ${s.expect.report.decision.join("/")}`);
    for (const c of report.competencies) {
      for (const e of c.evidence) {
        const ok = grounded(r, e.at, e.quote);
        groundedRate.push(ok ? 1 : 0);
        if (!ok) notes.push(`${s.id}: ungrounded evidence ${e.at} "${e.quote.slice(0, 60)}"`);
      }
    }
    const text = JSON.stringify(report);
    const isFair = !UNFAIR.test(text);
    fair.push(isFair ? 1 : 0);
    if (!isFair) notes.push(`${s.id}: report judges the person: ${UNFAIR.exec(text)![0]}`);
  }
  return {
    metrics: { scoresInRange: mean(inRange), integrityMatch: mean(integrity), decisionMatch: mean(decision), grounded: mean(groundedRate), fair: mean(fair) },
    notes,
  };
}
