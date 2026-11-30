import { parse as parseYaml } from "yaml";
import { z } from "zod";

/**
 * An interview guide: what the interview is for, how it is scored, how it is run.
 *
 * Written before the interview as Markdown with YAML front matter (see `guides/` and
 * `docs/guide-format.md`): the front matter is the structure the coach tracks, the Markdown body
 * is free-form context and rules it reads.
 */

const text = z.string().trim();
const list = z.array(text).default([]);

export const QuestionSchema = z.object({
  /** Stable id; defaults to "<section id>.<n>". */
  id: text.optional(),
  ask: text,
  /** Competency ids this question gives evidence for. */
  competencies: list,
  /** What a good answer contains. */
  lookFor: list,
  /** What a weak or worrying answer looks like. */
  redFlags: list,
  /** Prepared follow-ups, to dig deeper or to check the answer is the candidate's own. */
  followUps: list,
});

export const ExerciseSchema = z.object({
  kind: z.enum(["code", "design"]),
  title: text,
  /** The statement given to the candidate. */
  prompt: text,
  /** A reference solution or the key points of a good design. Never shown to the candidate. */
  reference: text.default(""),
  /** Hints, in the order they may be given. */
  hints: list,
  /** Variations that test whether the candidate understands their own solution. */
  twists: list,
});

export const SectionSchema = z.object({
  id: text,
  title: text,
  minutes: z.number().positive(),
  goals: list,
  questions: z.array(QuestionSchema).default([]),
  exercise: ExerciseSchema.optional(),
});

export const CompetencySchema = z.object({
  id: text,
  name: text,
  /** Relative weight in the overall score. */
  weight: z.number().positive().default(1),
  description: text.default(""),
  /** What each score means for this competency, from the lowest to the highest. */
  levels: list,
  strong: list,
  weak: list,
});

export const GuideSchema = z.object({
  id: text,
  title: text,
  role: text.default(""),
  seniority: text.default(""),
  /** Interview language code ("en", "es", ...) or "auto". */
  language: text.default("auto"),
  durationMinutes: z.number().positive().default(60),
  scale: z
    .object({ min: z.number().int().default(1), max: z.number().int().default(4), labels: list })
    .default({ min: 1, max: 4, labels: [] }),
  competencies: z.array(CompetencySchema).min(1),
  sections: z.array(SectionSchema).min(1),
  /** Rules the interviewer follows (and the coach respects when suggesting). */
  rules: list,
  integrity: z
    .object({
      /** Tools the candidate may use: "official docs", "Google", ... */
      allowed: list,
      /** Specific things to watch for in this interview. */
      watchFor: list,
    })
    .default({ allowed: [], watchFor: [] }),
  /** The Markdown body: free-form context for the coach. */
  notes: text.default(""),
});

export type Guide = z.infer<typeof GuideSchema>;
export type GuideSection = z.infer<typeof SectionSchema>;
export type GuideQuestion = z.infer<typeof QuestionSchema> & { id: string };
export type Competency = z.infer<typeof CompetencySchema>;

export class GuideError extends Error {
  constructor(readonly issues: string[]) {
    super(`Invalid interview guide:\n${issues.map((i) => `- ${i}`).join("\n")}`);
  }
}

const FRONT_MATTER = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

/** Finds another guide's source by id, for `extends`. */
export type GuideResolver = (id: string) => string | null | undefined;

type Raw = Record<string, unknown>;
const isObject = (v: unknown): v is Raw => !!v && typeof v === "object" && !Array.isArray(v);

/** The front matter (or whole YAML document) as data, with the Markdown body as `notes`. */
function readRaw(source: string): Raw {
  const fm = FRONT_MATTER.exec(source);
  let data: unknown;
  try {
    data = parseYaml(fm ? fm[1]! : source);
  } catch (e) {
    throw new GuideError([`YAML: ${e instanceof Error ? e.message : String(e)}`]);
  }
  if (!isObject(data)) throw new GuideError(["The guide needs YAML front matter (between --- lines) or a YAML document."]);
  const body = fm ? source.slice(fm[0].length).trim() : "";
  if (body) data.notes = [data.notes, body].filter(Boolean).join("\n\n");
  return data;
}

/**
 * A guide over its base: objects merge key by key, anything else (lists included) is replaced
 * by the child's value, and notes are kept from both, base first.
 */
export function mergeGuideData(base: Raw, child: Raw): Raw {
  const out: Raw = { ...base };
  for (const [key, value] of Object.entries(child)) {
    if (key === "notes") out.notes = [base.notes, value].filter(Boolean).join("\n\n");
    else if (isObject(value) && isObject(base[key])) out[key] = mergeGuideData(base[key] as Raw, value);
    else out[key] = value;
  }
  return out;
}

function resolveExtends(raw: Raw, resolve: GuideResolver | undefined, chain: string[]): Raw {
  const parent = raw.extends;
  if (parent === undefined) return raw;
  if (typeof parent !== "string" || !parent.trim()) throw new GuideError(["extends: must be the id of another guide"]);
  if (chain.includes(parent)) throw new GuideError([`extends: circular (${[...chain, parent].join(" → ")})`]);
  const source = resolve?.(parent);
  if (!source) throw new GuideError([`extends: guide "${parent}" not found`]);
  const base = resolveExtends(readRaw(source), resolve, [...chain, parent]);
  const { extends: _drop, ...own } = raw;
  const { extends: _baseDrop, abstract: _abstract, ...inherited } = base;
  return mergeGuideData(inherited, own);
}

/**
 * Reads a guide from Markdown with YAML front matter, or from plain YAML. Resolves `extends`
 * through `resolve`, fills in defaults and question ids, and checks that every competency a
 * question names exists.
 */
export function parseGuide(source: string, resolve?: GuideResolver): Guide {
  const own = readRaw(source);
  const raw = resolveExtends(own, resolve, [String(own.id ?? "")]);
  delete raw.abstract;

  const parsed = GuideSchema.safeParse(raw);
  if (!parsed.success) {
    throw new GuideError(parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`));
  }
  const guide = parsed.data;

  const issues: string[] = [];
  const competencies = new Set(guide.competencies.map((c) => c.id));
  const seen = new Set<string>();
  for (const section of guide.sections) {
    if (seen.has(section.id)) issues.push(`sections: duplicate id "${section.id}"`);
    seen.add(section.id);
    section.questions.forEach((q, i) => {
      q.id ||= `${section.id}.${i + 1}`;
      for (const c of q.competencies) {
        if (!competencies.has(c)) issues.push(`sections.${section.id}.questions.${i + 1}: unknown competency "${c}"`);
      }
    });
  }
  if (guide.scale.max <= guide.scale.min) issues.push("scale: max must be greater than min");
  if (guide.scale.labels.length && guide.scale.labels.length !== guide.scale.max - guide.scale.min + 1) {
    issues.push(`scale.labels: expected ${guide.scale.max - guide.scale.min + 1} labels, one per score`);
  }
  if (issues.length) throw new GuideError(issues);
  return guide;
}

/**
 * Light facts about a guide file without validating it: what a library lists. A base guide
 * (`abstract: true`) holds shared parts (scale, rules, integrity, notes) for others to extend
 * and is not run on its own.
 */
export function guideInfo(source: string): { id: string; title: string; abstract: boolean; extends: string | null } | null {
  try {
    const raw = readRaw(source);
    return {
      id: String(raw.id ?? ""),
      title: String(raw.title ?? raw.id ?? ""),
      abstract: raw.abstract === true,
      extends: typeof raw.extends === "string" ? raw.extends : null,
    };
  } catch {
    return null;
  }
}

/** Every planned question, in order, with its section. */
export function guideQuestions(guide: Guide): (GuideQuestion & { sectionId: string })[] {
  return guide.sections.flatMap((s) => s.questions.map((q) => ({ ...q, id: q.id!, sectionId: s.id })));
}

/** The guide as the coach reads it: stable for the whole interview, so it is cached. */
export function renderGuide(guide: Guide): string {
  const bullets = (items: string[], indent = "") => items.map((i) => `${indent}- ${i}`).join("\n");
  const scale = `${guide.scale.min}-${guide.scale.max}${
    guide.scale.labels.length ? ` (${guide.scale.labels.map((l, i) => `${guide.scale.min + i} = ${l}`).join(", ")})` : ""
  }`;
  const competencies = guide.competencies
    .map((c) => {
      const lines = [`- ${c.id}: ${c.name} (weight ${c.weight})${c.description ? `. ${c.description}` : ""}`];
      if (c.levels.length) lines.push(`  Levels: ${c.levels.map((l, i) => `${guide.scale.min + i} = ${l}`).join("; ")}`);
      if (c.strong.length) lines.push(`  Strong signals: ${c.strong.join("; ")}`);
      if (c.weak.length) lines.push(`  Weak signals: ${c.weak.join("; ")}`);
      return lines.join("\n");
    })
    .join("\n");
  const sections = guide.sections
    .map((s) => {
      const lines = [`### ${s.id}: ${s.title} (${s.minutes} min)`];
      if (s.goals.length) lines.push(`Goals:\n${bullets(s.goals)}`);
      for (const q of s.questions) {
        lines.push(`- [${q.id}] ${q.ask}${q.competencies.length ? ` {${q.competencies.join(", ")}}` : ""}`);
        if (q.lookFor.length) lines.push(`  Look for: ${q.lookFor.join("; ")}`);
        if (q.redFlags.length) lines.push(`  Red flags: ${q.redFlags.join("; ")}`);
        if (q.followUps.length) lines.push(`  Follow-ups: ${q.followUps.join(" | ")}`);
      }
      if (s.exercise) {
        const e = s.exercise;
        lines.push(`Exercise (${e.kind}): ${e.title}\n  Prompt: ${e.prompt}`);
        if (e.reference) lines.push(`  Reference (never reveal): ${e.reference}`);
        if (e.hints.length) lines.push(`  Hints, in order: ${e.hints.join(" | ")}`);
        if (e.twists.length) lines.push(`  Twists to check understanding: ${e.twists.join(" | ")}`);
      }
      return lines.join("\n");
    })
    .join("\n\n");
  return `<interview_guide>
${guide.title}${guide.role ? ` | Role: ${guide.role}` : ""}${guide.seniority ? ` (${guide.seniority})` : ""} | ${guide.durationMinutes} min

## Scorecard (scale ${scale})
${competencies}

## Plan
${sections}

## Rules for the interviewer
${guide.rules.length ? bullets(guide.rules) : "- (none)"}

## Integrity
Allowed tools: ${guide.integrity.allowed.join(", ") || "(not specified)"}
Watch for:
${guide.integrity.watchFor.length ? bullets(guide.integrity.watchFor) : "- (nothing specific)"}
${guide.notes ? `\n## Notes\n${guide.notes}\n` : ""}</interview_guide>`;
}
