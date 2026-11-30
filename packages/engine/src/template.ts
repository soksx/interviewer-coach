import { parse as parseYaml } from "yaml";
import { z } from "zod";

/**
 * A small Mustache subset for report templates, so a template stays readable Markdown:
 *
 *   {{name}}  {{a.b}}              a value (not escaped: the output is Markdown)
 *   {{#list}}…{{.}}…{{/list}}      repeat for each item; inside, names look up the item first
 *   {{#flag}}…{{/flag}}            render once when the value is truthy (non-empty, non-zero)
 *   {{^list}}…{{/list}}            render when the value is empty or missing
 *
 * A section tag alone on its line takes the line with it, so templates do not leave blank lines.
 */

export class TemplateError extends Error {}

type Node = string | { kind: "var"; name: string } | { kind: "section" | "inverted"; name: string; children: Node[] };

const TAG = /\{\{\s*([#^/]?)\s*([\w.-]+|\.)\s*\}\}/g;

function parse(template: string): Node[] {
  const source = template.replace(/^[ \t]*(\{\{\s*[#^/][^}]*\}\})[ \t]*\r?\n/gm, "$1");
  const root: Node[] = [];
  const stack: { name: string; children: Node[] }[] = [{ name: "", children: root }];
  let last = 0;
  for (const m of source.matchAll(TAG)) {
    const top = stack.at(-1)!;
    if (m.index > last) top.children.push(source.slice(last, m.index));
    last = m.index + m[0].length;
    const [, sigil, name] = m as unknown as [string, string, string];
    if (sigil === "#" || sigil === "^") {
      const node = { kind: sigil === "#" ? ("section" as const) : ("inverted" as const), name, children: [] as Node[] };
      top.children.push(node);
      stack.push(node);
    } else if (sigil === "/") {
      if (stack.length === 1 || top.name !== name) throw new TemplateError(`{{/${name}}} closes ${stack.length === 1 ? "nothing" : `{{#${top.name}}}`}`);
      stack.pop();
    } else {
      top.children.push({ kind: "var", name });
    }
  }
  if (stack.length > 1) throw new TemplateError(`{{#${stack.at(-1)!.name}}} is never closed`);
  if (last < source.length) stack[0]!.children.push(source.slice(last));
  return root;
}

function lookup(stack: unknown[], name: string): unknown {
  if (name === ".") return stack.at(-1);
  const [head, ...rest] = name.split(".");
  for (let i = stack.length - 1; i >= 0; i--) {
    const ctx = stack[i];
    if (ctx && typeof ctx === "object" && head! in (ctx as object)) {
      return rest.reduce<unknown>((v, k) => (v && typeof v === "object" ? (v as Record<string, unknown>)[k] : undefined), (ctx as Record<string, unknown>)[head!]);
    }
  }
  return undefined;
}

const empty = (v: unknown) => v === undefined || v === null || v === false || v === "" || v === 0 || (Array.isArray(v) && v.length === 0);

function renderNodes(nodes: Node[], stack: unknown[]): string {
  let out = "";
  for (const node of nodes) {
    if (typeof node === "string") out += node;
    else if (node.kind === "var") {
      const v = lookup(stack, node.name);
      out += v === undefined || v === null ? "" : String(v);
    } else {
      const v = lookup(stack, node.name);
      if (node.kind === "inverted") out += empty(v) ? renderNodes(node.children, stack) : "";
      else if (Array.isArray(v)) for (const item of v) out += renderNodes(node.children, [...stack, item]);
      else if (!empty(v)) out += renderNodes(node.children, typeof v === "object" ? [...stack, v] : stack);
    }
  }
  return out;
}

/** Renders a template against data. Throws TemplateError on unbalanced tags. */
export function renderTemplate(template: string, data: unknown): string {
  return renderNodes(parse(template), [data])
    .replace(/\n{3,}/g, "\n\n")
    .trimEnd()
    .concat("\n");
}

// ---- report templates ----------------------------------------------------------------

export const ReportTemplateMetaSchema = z.object({
  id: z.string().trim().min(1),
  name: z.string().trim().min(1),
  description: z.string().default(""),
  /**
   * Sections the report model writes for this template, beyond the standard scorecard. Each is
   * available in the body as {{sections.<id>}}.
   */
  sections: z
    .array(z.object({ id: z.string().regex(/^[\w-]+$/), title: z.string(), instructions: z.string() }))
    .default([]),
});

export type ReportTemplate = z.infer<typeof ReportTemplateMetaSchema> & { body: string };

const FRONT_MATTER = /^﻿?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

export function parseReportTemplate(source: string): ReportTemplate {
  const fm = FRONT_MATTER.exec(source);
  if (!fm) throw new TemplateError("A report template starts with YAML front matter (id, name, optional sections).");
  let meta: unknown;
  try {
    meta = parseYaml(fm[1]!);
  } catch (e) {
    throw new TemplateError(`YAML: ${e instanceof Error ? e.message : String(e)}`);
  }
  const parsed = ReportTemplateMetaSchema.safeParse(meta);
  if (!parsed.success) throw new TemplateError(parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("\n"));
  const body = source.slice(fm[0].length);
  parse(body); // balanced tags
  return { ...parsed.data, body };
}

export const DEFAULT_REPORT_TEMPLATE = `---
id: default
name: Standard scorecard
description: Recommendation, scorecard table, evidence per competency, integrity and coverage.
# Extra sections the report model writes for this template. Use them in the body as
# {{sections.<id>}}. Delete or add your own.
sections:
  - id: committee
    title: For the hiring committee
    instructions: Two or three sentences a hiring committee can read in ten seconds. The decision, the main reason, the main risk.
---
# {{title}}: {{candidate}}

{{date}} · {{duration}}{{#interviewer}} · Interviewer: {{interviewer}}{{/interviewer}}

**Recommendation: {{decision}}**{{#overall}} · Overall {{overall}} / {{scaleMax}}{{/overall}} · Integrity: {{integrity.label}}

{{sections.committee}}

{{summary}}

## Scorecard ({{scale}})

| Competency | Weight | Score | Confidence |
|---|---|---|---|
{{#competencies}}
| {{name}} | {{weight}} | {{score}} | {{confidence}} |
{{/competencies}}

{{recommendation}}

## Strengths

{{#strengths}}
- {{.}}
{{/strengths}}
{{^strengths}}
- (none noted)
{{/strengths}}

## Concerns

{{#concerns}}
- {{.}}
{{/concerns}}
{{^concerns}}
- (none noted)
{{/concerns}}

## Evidence

{{#competencies}}
### {{name}}: {{score}}

{{rationale}}

{{#evidence}}
- \`{{at}}\` "{{quote}}": {{note}}
{{/evidence}}
{{^evidence}}
_No evidence._
{{/evidence}}

{{/competencies}}
## Integrity: {{integrity.label}}

{{integrity.summary}}

{{#integrity.signals}}
- \`{{at}}\` {{observation}} _Could also be:_ {{alternative}}{{#checked}} _Checked:_ {{checked}}{{/checked}}
{{/integrity.signals}}

## Coverage

{{coverage.note}}

{{#coverage.missed}}
- Not covered: {{.}}
{{/coverage.missed}}

## For the next round

{{#nextRound}}
- {{.}}
{{/nextRound}}

---
_Drafted by Interviewer Coach from the interview; the transcript itself is not kept. Scores are a suggestion: the interviewer reviews and owns them._
`;
