import { guideQuestions, type Guide, type GuideQuestion } from "./guide.ts";
import { resolveLanguage, type Language } from "./lang/index.ts";
import { overlap, tokenize } from "./text.ts";
import type { Evidence } from "./types.ts";

/** How much of a planned question must be in what the interviewer said for it to count as asked. */
const ASKED_OVERLAP = 0.6;

export interface SectionState {
  id: string;
  title: string;
  plannedMs: number;
  spentMs: number;
  questions: { id: string; ask: string; askedAt: number | null }[];
}

export interface CompetencyState {
  id: string;
  name: string;
  positive: number;
  negative: number;
}

export interface PlanState {
  elapsedMs: number;
  plannedMs: number;
  currentSection: string;
  sections: SectionState[];
  competencies: CompetencyState[];
  /** The next planned question that has not been asked. */
  next: (GuideQuestion & { sectionId: string }) | null;
  /** The current section has used its planned time. */
  overTime: boolean;
}

/**
 * Follows the interview against the guide: which section it is in, which planned questions were
 * asked, how long each part took, and how much evidence each competency has. Pure bookkeeping,
 * no model calls, so it updates instantly.
 */
export class PlanTracker {
  private current: string;
  private enteredAt = 0;
  private spent = new Map<string, number>();
  private asked = new Map<string, number>();
  readonly evidence: Evidence[] = [];
  private questions: (GuideQuestion & { sectionId: string })[];

  constructor(
    readonly guide: Guide,
    private lang: Language = resolveLanguage(guide.language),
  ) {
    this.current = guide.sections[0]!.id;
    this.questions = guideQuestions(guide);
  }

  get currentSection(): string {
    return this.current;
  }

  /** Moves to another section, charging the time so far to the one being left. */
  moveTo(sectionId: string, at: number): void {
    if (sectionId === this.current || !this.guide.sections.some((s) => s.id === sectionId)) return;
    this.spent.set(this.current, (this.spent.get(this.current) ?? 0) + Math.max(0, at - this.enteredAt));
    this.current = sectionId;
    this.enteredAt = at;
  }

  /**
   * Called with every interviewer turn. When it matches a planned question that has not been
   * asked yet, marks it asked and follows the interview to that question's section.
   */
  interviewerSaid(text: string, at: number): (GuideQuestion & { sectionId: string }) | null {
    if (tokenize(text, this.lang).length < 3) return null;
    let best: { q: GuideQuestion & { sectionId: string }; score: number } | null = null;
    for (const q of this.questions) {
      if (this.asked.has(q.id)) continue;
      const score = overlap(q.ask, text, this.lang);
      // Prefer the current section on ties: interviews mostly go in order.
      const bonus = q.sectionId === this.current ? 0.05 : 0;
      if (score >= ASKED_OVERLAP && (!best || score + bonus > best.score)) best = { q, score: score + bonus };
    }
    if (!best) return null;
    this.markAsked(best.q.id, at);
    return best.q;
  }

  markAsked(questionId: string, at: number): void {
    const q = this.questions.find((x) => x.id === questionId);
    if (!q) return;
    this.asked.set(q.id, at);
    this.moveTo(q.sectionId, at);
  }

  /** A coding or design exercise appeared on the shared screen: go to the section that has it. */
  exerciseShown(kind: "code" | "design", at: number): void {
    const section = this.guide.sections.find((s) => s.exercise?.kind === kind);
    if (section) this.moveTo(section.id, at);
  }

  addEvidence(e: Evidence): void {
    if (this.guide.competencies.some((c) => c.id === e.competency)) this.evidence.push(e);
  }

  state(now: number): PlanState {
    const sections = this.guide.sections.map((s) => ({
      id: s.id,
      title: s.title,
      plannedMs: s.minutes * 60_000,
      spentMs: (this.spent.get(s.id) ?? 0) + (s.id === this.current ? Math.max(0, now - this.enteredAt) : 0),
      questions: s.questions.map((q) => ({ id: q.id!, ask: q.ask, askedAt: this.asked.get(q.id!) ?? null })),
    }));
    const current = sections.find((s) => s.id === this.current)!;
    const overTime = current.spentMs >= current.plannedMs;
    const unasked = (sectionId: string) => this.questions.find((q) => q.sectionId === sectionId && !this.asked.has(q.id));
    // Stay in the section while it has time and questions; then move on to the next one with questions.
    let next = overTime ? undefined : unasked(this.current);
    if (!next) {
      const order = this.guide.sections.map((s) => s.id);
      const after = order.slice(order.indexOf(this.current) + 1);
      for (const id of [...after, this.current]) {
        next = unasked(id);
        if (next) break;
      }
    }
    return {
      elapsedMs: now,
      plannedMs: this.guide.durationMinutes * 60_000,
      currentSection: this.current,
      sections,
      competencies: this.guide.competencies.map((c) => ({
        id: c.id,
        name: c.name,
        positive: this.evidence.filter((e) => e.competency === c.id && e.polarity === "+").length,
        negative: this.evidence.filter((e) => e.competency === c.id && e.polarity === "-").length,
      })),
      next: next ?? null,
      overTime,
    };
  }
}

/** The plan state as the live model reads it. */
export function renderPlanState(p: PlanState, clock: (ms: number) => string): string {
  const section = p.sections.find((s) => s.id === p.currentSection)!;
  const unasked = section.questions.filter((q) => q.askedAt === null).map((q) => `- [${q.id}] ${q.ask}`);
  const thin = p.competencies.filter((c) => c.positive + c.negative === 0).map((c) => c.id);
  return `<plan_status>
Elapsed: ${clock(p.elapsedMs)} of ${clock(p.plannedMs)}
Current section: ${section.id} (${section.title}), ${clock(section.spentMs)} of ${clock(section.plannedMs)}${p.overTime ? " — OVER TIME" : ""}
Unasked in this section:
${unasked.join("\n") || "- (none)"}
Next planned question: ${p.next ? `[${p.next.id}] ${p.next.ask}` : "(none left)"}
Competencies with no evidence yet: ${thin.join(", ") || "(none)"}
</plan_status>`;
}
