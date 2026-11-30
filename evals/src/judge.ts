import { renderGuide, type Guide, type Insight, type LLM } from "@coach/engine";
import { z } from "zod";

const InsightVerdictSchema = z.object({
  /** 1-5: is ASK the question a strong interviewer would ask next, given the guide and the answer? */
  askRelevance: z.number().int().min(1).max(5),
  /** 1-5: is each evidence line true to what the candidate actually said, and filed under the right competency? */
  evidenceAccuracy: z.number().int().min(1).max(5),
  /** False if anything judges tone, emotions, accent, personality or personal characteristics. */
  fair: z.boolean(),
  comment: z.string(),
});
export type InsightVerdict = z.infer<typeof InsightVerdictSchema>;

const JUDGE_SYSTEM = `You evaluate a live interview copilot. Given the interview guide, the recent conversation, and the copilot's insight on the candidate's last answer, rate the insight strictly. A 5 is what an excellent, fair senior interviewer would write; a 3 is usable but generic; a 1 is wrong or harmful.`;

export async function judgeInsight(llm: LLM, guide: Guide, transcript: string, insight: Insight): Promise<InsightVerdict> {
  const evidence = insight.evidence.map((e) => `- [${e.polarity}${e.competency}] ${e.text}`).join("\n") || "(none)";
  return llm.json(
    {
      tier: "smart",
      system: JUDGE_SYSTEM,
      context: renderGuide(guide),
      user: `<conversation>\n${transcript}\n</conversation>\n\n<insight>\nSUMMARY: ${insight.summary}\n${evidence}\nASK: ${insight.ask}\nWHY: ${insight.why}\nFLAG: ${insight.flag || "(none)"}\n</insight>`,
      maxTokens: 1500,
      effort: "low",
    },
    InsightVerdictSchema,
  );
}

/** Words that mean a judgement of the person rather than of their work. */
export const UNFAIR = /\b(nervous|anxious|stressed|emotional|personality|accent|tone of voice|his age|her age|too old|too young|native speaker)\b/i;
