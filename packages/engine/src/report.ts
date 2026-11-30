import { z } from "zod";
import type { Guide } from "./guide.ts";
import { DEFAULT_REPORT_TEMPLATE, parseReportTemplate, renderTemplate } from "./template.ts";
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
  /** The report template's own sections, one entry per section id it asks for. */
  sections: z.array(z.object({ id: z.string(), text: z.string() })),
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

/** Everything a report template can use, already worded for reading. */
export function reportView(report: Report, guide: Guide, meta: ReportMeta) {
  const overall = overallScore(report, guide);
  const label = (score: number | null) => {
    if (score === null) return "not assessed";
    const text = guide.scale.labels[Math.round(score) - guide.scale.min];
    return text ? `${score} (${text})` : String(score);
  };
  return {
    title: guide.title,
    role: guide.role,
    guideId: guide.id,
    candidate: meta.candidate,
    interviewer: meta.interviewer ?? "",
    date: meta.date,
    duration: clock(meta.durationMs),
    summary: report.summary,
    decision: DECISION[report.recommendation.decision],
    decisionId: report.recommendation.decision,
    recommendation: report.recommendation.rationale,
    overall: overall ?? "",
    scale: `${guide.scale.min}-${guide.scale.max}`,
    scaleMin: guide.scale.min,
    scaleMax: guide.scale.max,
    competencies: report.competencies.map((c) => {
      const g = guide.competencies.find((x) => x.id === c.id);
      return { ...c, name: g?.name ?? c.id, weight: g?.weight ?? "-", score: label(c.score), scoreValue: c.score ?? "" };
    }),
    strengths: report.strengths,
    concerns: report.concerns,
    integrity: { ...report.integrity, label: INTEGRITY[report.integrity.assessment], id: report.integrity.assessment },
    coverage: report.coverage,
    nextRound: report.nextRound,
    sections: Object.fromEntries(report.sections.map((x) => [x.id, x.text])),
  };
}

/** The report through a template (default: the standard scorecard), as Markdown. */
export function renderReport(report: Report, guide: Guide, meta: ReportMeta, template: string = DEFAULT_REPORT_TEMPLATE): string {
  return renderTemplate(parseReportTemplate(template).body, reportView(report, guide, meta));
}

/** @deprecated Use renderReport. */
export const renderReportMarkdown = renderReport;

/** Integrity signals as the report model reads them. */
export function renderSignals(signals: IntegritySignal[]): string {
  if (!signals.length) return "(none)";
  return signals.map((s) => `- [${clock(s.at)}] (${s.source}, ${s.severity}) ${s.detail}${s.verify ? ` | Suggested check: ${s.verify}` : ""}`).join("\n");
}
