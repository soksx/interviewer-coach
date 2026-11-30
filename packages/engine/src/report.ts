import { z } from "zod";
import type { Guide } from "./guide.ts";
import { clock } from "./text.ts";
import type { IntegritySignal } from "./types.ts";

const EvidenceRefSchema = z.object({
  /** "mm:ss" into the interview. */
  at: z.string(),
  /** A short quote, or a description of code or a diagram. */
  quote: z.string(),
  /** What it shows about the competency. */
  note: z.string(),
});

export const ReportSchema = z.object({
  /** Three to five sentences for someone who was not in the interview. */
  summary: z.string(),
  competencies: z.array(
    z.object({
      id: z.string(),
      /** On the guide's scale; null when there was not enough evidence. */
      score: z.number().nullable(),
      confidence: z.enum(["low", "medium", "high"]),
      rationale: z.string(),
      evidence: z.array(EvidenceRefSchema),
    }),
  ),
  strengths: z.array(z.string()),
  concerns: z.array(z.string()),
  integrity: z.object({
    assessment: z.enum(["no-concerns", "some-signals", "significant-signals"]),
    summary: z.string(),
    signals: z.array(z.object({ at: z.string(), observation: z.string(), alternative: z.string(), checked: z.string() })),
  }),
  coverage: z.object({
    /** Planned questions or exercises that were not covered. */
    missed: z.array(z.string()),
    note: z.string(),
  }),
  recommendation: z.object({
    decision: z.enum(["strong-yes", "yes", "lean-no", "no", "insufficient-evidence"]),
    rationale: z.string(),
  }),
  /** What a next interviewer should dig into. */
  nextRound: z.array(z.string()),
});
export type Report = z.infer<typeof ReportSchema>;

/** Weighted average of the scored competencies, on the guide's scale; null if none was scored. */
export function overallScore(report: Report, guide: Guide): number | null {
  let sum = 0;
  let weights = 0;
  for (const c of report.competencies) {
    const weight = guide.competencies.find((g) => g.id === c.id)?.weight;
    if (c.score === null || weight === undefined) continue;
    sum += c.score * weight;
    weights += weight;
  }
  return weights ? Math.round((sum / weights) * 10) / 10 : null;
}

const DECISION: Record<Report["recommendation"]["decision"], string> = {
  "strong-yes": "Strong yes",
  yes: "Yes",
  "lean-no": "Lean no",
  no: "No",
  "insufficient-evidence": "Insufficient evidence",
};

const INTEGRITY: Record<Report["integrity"]["assessment"], string> = {
  "no-concerns": "No concerns",
  "some-signals": "Some signals",
  "significant-signals": "Significant signals",
};

export interface ReportMeta {
  candidate: string;
  interviewer?: string;
  date: string;
  durationMs: number;
}

/** The report as Markdown, ready to paste into an ATS or a doc. */
export function renderReportMarkdown(report: Report, guide: Guide, meta: ReportMeta): string {
  const overall = overallScore(report, guide);
  const scale = `${guide.scale.min}-${guide.scale.max}`;
  const label = (score: number | null) => {
    if (score === null) return "not assessed";
    const text = guide.scale.labels[Math.round(score) - guide.scale.min];
    return text ? `${score} (${text})` : String(score);
  };
  const rows = report.competencies.map((c) => {
    const g = guide.competencies.find((x) => x.id === c.id);
    return `| ${g?.name ?? c.id} | ${g?.weight ?? "-"} | ${label(c.score)} | ${c.confidence} |`;
  });
  const details = report.competencies.map((c) => {
    const g = guide.competencies.find((x) => x.id === c.id);
    const evidence = c.evidence.map((e) => `- \`${e.at}\` "${e.quote}": ${e.note}`).join("\n");
    return `### ${g?.name ?? c.id}: ${label(c.score)}\n\n${c.rationale}\n\n${evidence || "_No evidence._"}`;
  });
  const signals = report.integrity.signals
    .map((s) => `- \`${s.at}\` ${s.observation} _Could also be:_ ${s.alternative}${s.checked ? ` _Checked:_ ${s.checked}` : ""}`)
    .join("\n");
  const list = (items: string[]) => (items.length ? items.map((i) => `- ${i}`).join("\n") : "- (none)");

  return `# ${guide.title}: ${meta.candidate}

${meta.date} · ${clock(meta.durationMs)}${meta.interviewer ? ` · Interviewer: ${meta.interviewer}` : ""}

**Recommendation: ${DECISION[report.recommendation.decision]}**${overall !== null ? ` · Overall ${overall} / ${guide.scale.max}` : ""} · Integrity: ${INTEGRITY[report.integrity.assessment]}

${report.summary}

## Scorecard (${scale})

| Competency | Weight | Score | Confidence |
|---|---|---|---|
${rows.join("\n")}

${report.recommendation.rationale}

## Strengths

${list(report.strengths)}

## Concerns

${list(report.concerns)}

## Evidence

${details.join("\n\n")}

## Integrity: ${INTEGRITY[report.integrity.assessment]}

${report.integrity.summary}

${signals}

## Coverage

${report.coverage.note}

${report.coverage.missed.length ? `Not covered:\n${list(report.coverage.missed)}` : ""}

## For the next round

${list(report.nextRound)}

---
_Drafted by Interviewer Coach from the transcript and the shared screen. Scores are a suggestion: the interviewer reviews and owns them._
`;
}

/** Integrity signals as the report model reads them. */
export function renderSignals(signals: IntegritySignal[]): string {
  if (!signals.length) return "(none)";
  return signals.map((s) => `- [${clock(s.at)}] (${s.source}, ${s.severity}) ${s.detail}${s.verify ? ` | Suggested check: ${s.verify}` : ""}`).join("\n");
}
