import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { NO_SCREEN, parseGuide, type Guide, type Role, type ScreenObservation } from "@coach/engine";
import { z } from "zod";

const ROOT = new URL("../..", import.meta.url).pathname;
const at = z.string().regex(/^\d{1,3}:\d{2}$/).transform((s) => {
  const [m, sec] = s.split(":").map(Number);
  return (m! * 60 + sec!) * 1000;
});
const role = z.enum(["interviewer", "candidate", "observer"]);

const EventSchema = z.union([
  z.object({
    at,
    /** Someone speaks: on your microphone, or on the call (voice = diarized speaker). */
    say: z.object({
      source: z.enum(["mic", "call"]),
      voice: z.number().int().optional(),
      text: z.string(),
      /** A mic line that is the call leaking through your speakers: it must not reach the transcript. */
      echo: z.boolean().optional(),
    }),
  }),
  /** The vision model's reading of the shared screen at that moment (vision itself is not evaluated here). */
  z.object({ at, screen: z.record(z.string(), z.unknown()) }),
  /** You name a voice or change its role, as in the Live view. */
  z.object({ at, assign: z.object({ id: z.string(), name: z.string().optional(), role }) }),
  /** You say a voice is someone already known (the call gave them a second number). */
  z.object({ at, merge: z.object({ from: z.string(), into: z.string() }) }),
  z.object({ at, note: z.string() }),
]);
export type ScenarioEvent = z.infer<typeof EventSchema>;

export const ScenarioSchema = z.object({
  id: z.string(),
  description: z.string(),
  guide: z.string(),
  /** Voices known before the call; the rest get the session's defaults. */
  participants: z.array(z.object({ source: z.enum(["mic", "call"]), voice: z.number().int().default(0), name: z.string(), role })).default([]),
  timeline: z.array(EventSchema).min(1),
  expect: z.object({
    /** Planned question ids that are asked, in any order. */
    asked: z.array(z.string()),
    finalSection: z.string(),
    /** Voice ids the app should suggest merging into another participant, before you do. */
    suggestions: z.record(z.string(), z.string()).default({}),
    /** For each local signal source, whether the scenario should raise it. */
    signals: z.object({ timing: z.boolean(), code: z.boolean(), screen: z.boolean() }),
    /** Evidence expected after the n-th candidate answer (1-based): "+competency" or "-competency". */
    insights: z.array(z.object({ answer: z.number().int().positive(), evidence: z.array(z.string()) })).default([]),
    report: z.object({
      scores: z.record(z.string(), z.tuple([z.number().nullable(), z.number().nullable()])),
      integrity: z.array(z.enum(["no-concerns", "some-signals", "significant-signals"])),
      decision: z.array(z.enum(["strong-yes", "yes", "lean-no", "no", "insufficient-evidence"])),
    }),
  }),
});
export type Scenario = z.infer<typeof ScenarioSchema>;

export function screen(patch: Record<string, unknown>): ScreenObservation {
  return { ...NO_SCREEN, shared: true, kind: "other", ...(patch as Partial<ScreenObservation>) };
}

const guidesDir = join(ROOT, "guides");
const guideSource = (id: string) => {
  try {
    return readFileSync(join(guidesDir, `${id}.md`), "utf8");
  } catch {
    return null;
  }
};

export function loadGuide(id: string): Guide {
  const source = guideSource(id);
  if (!source) throw new Error(`guide ${id} not found in guides/`);
  return parseGuide(source, guideSource);
}

export function loadScenarios(only?: string[]): Scenario[] {
  const dir = join(ROOT, "evals/datasets/scenarios");
  return readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .map((f) => {
      const parsed = ScenarioSchema.safeParse(JSON.parse(readFileSync(join(dir, f), "utf8")));
      if (!parsed.success) throw new Error(`${f}: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
      return parsed.data;
    })
    .filter((s) => !only?.length || only.includes(s.id));
}

export type { Role };
