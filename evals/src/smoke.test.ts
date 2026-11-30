import { expect, test } from "bun:test";
import { MockLLM, type LlmRequest } from "@coach/engine";
import type { z } from "zod";
import { loadScenarios } from "./scenario.ts";
import { insightSuite, reportSuite } from "./suites.ts";

/** The live suites' plumbing, without model calls: the mock answers the judge too. */
class JudgingMock extends MockLLM {
  override async json<T>(req: LlmRequest, schema: z.ZodType<T>): Promise<T> {
    if (req.system.startsWith("You evaluate a live interview copilot")) return schema.parse({ askRelevance: 4, evidenceAccuracy: 4, fair: true, comment: "ok" });
    return super.json(req, schema);
  }
}

test("insight and report suites run end to end on a mock model", async () => {
  const scenarios = loadScenarios(["honest-strong"]);
  const llm = new JudgingMock(0);
  llm.insight = "SUMMARY: Owned webhook delivery.\n- [+ownership] Own decision, with numbers.\nASK: How did you know it worked?\nWHY: Depth.";
  const insight = await insightSuite(scenarios, llm);
  expect(insight.metrics.askRelevance).toBe(4);
  expect(insight.metrics.fair).toBe(1);
  const report = await reportSuite(scenarios, llm, insight.replays);
  // The mock report scores nothing and says "insufficient evidence": ranges and decision miss,
  // which shows the checks are live; integrity and fairness match.
  expect(report.metrics.scoresInRange).toBe(0);
  expect(report.metrics.decisionMatch).toBe(0);
  expect(report.metrics.integrityMatch).toBe(1);
  expect(report.metrics.fair).toBe(1);
});
