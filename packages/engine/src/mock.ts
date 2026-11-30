import type { z } from "zod";
import type { LLM, LlmRequest, LlmResult } from "./llm.ts";
import { BRIEF_SYSTEM, INSIGHT_SYSTEM, REPORT_SYSTEM, SCREEN_SYSTEM } from "./prompts.ts";
import type { Report } from "./report.ts";
import type { CandidateBrief, ScreenObservation } from "./types.ts";

const INSIGHT = `SUMMARY: Demo mode: add an API key in Settings for real insights.
- [+demo] Evidence for a competency appears here.
- [-demo] Evidence against it appears here.
ASK: What would change in your approach if the input did not fit in memory?
WHY: Checks depth beyond the first answer.`;

const BRIEF: CandidateBrief = {
  name: "Demo candidate",
  headline: "Demo mode: add an API key to read the CV",
  claims: [],
  gaps: [],
  keyterms: [],
};

export const NO_SCREEN: ScreenObservation = {
  shared: false,
  kind: "none",
  title: "",
  activity: "",
  code: { language: "", text: "" },
  diagram: { nodes: [], edges: [] },
  integrity: [],
};

/** Competency ids as `renderGuide` lists them ("- id: Name (weight n)"). */
function competencyIds(context = ""): string[] {
  const block = /## Scorecard[^\n]*\n([\s\S]*?)\n## /.exec(context)?.[1] ?? "";
  return [...block.matchAll(/^- ([\w.-]+): /gm)].map((m) => m[1]!);
}

/** Offline stand-in that streams canned output word by word. Used in demo mode and in tests. */
export class MockLLM implements LLM {
  /** What the mock "sees" on the shared screen; tests set this. */
  screen: ScreenObservation = NO_SCREEN;
  /** Live insight text; tests set this. */
  insight = INSIGHT;
  readonly requests: LlmRequest[] = [];

  constructor(private delayMs = 12) {}

  async stream(req: LlmRequest, onText: (delta: string, full: string) => void): Promise<LlmResult> {
    this.requests.push(req);
    const started = performance.now();
    const chunks = (req.system === INSIGHT_SYSTEM ? this.insight : "SKIP").match(/\S+\s*/g) ?? [];
    let full = "";
    let ttftMs = 0;
    for (const chunk of chunks) {
      if (this.delayMs) await new Promise((r) => setTimeout(r, this.delayMs));
      if (req.signal?.aborted) throw Object.assign(new Error("aborted"), { name: "AbortError" });
      if (!full) ttftMs = performance.now() - started;
      full += chunk;
      onText(chunk, full);
    }
    return { text: full, timing: { ttftMs, totalMs: performance.now() - started, model: "mock" } };
  }

  async json<T>(req: LlmRequest, schema: z.ZodType<T>): Promise<T> {
    this.requests.push(req);
    if (req.system === SCREEN_SYSTEM) return schema.parse(this.screen);
    if (req.system === BRIEF_SYSTEM) return schema.parse(BRIEF);
    if (req.system === REPORT_SYSTEM) {
      const report: Report = {
        summary: "Demo report: add an API key in Settings to write a real one from the interview.",
        competencies: competencyIds(req.context).map((id) => ({ id, score: null, confidence: "low", rationale: "Demo mode.", evidence: [] })),
        strengths: [],
        concerns: [],
        integrity: { assessment: "no-concerns", summary: "Demo mode.", signals: [] },
        coverage: { missed: [], note: "Demo mode." },
        recommendation: { decision: "insufficient-evidence", rationale: "Demo mode." },
        nextRound: [],
        sections: [...(/<template_sections>([\s\S]*?)<\/template_sections>/.exec(req.user)?.[1] ?? "").matchAll(/^- ([\w-]+) \(/gm)].map((m) => ({ id: m[1]!, text: "Demo mode." })),
      };
      return schema.parse(report);
    }
    throw new Error("MockLLM does not support this request.");
  }
}
