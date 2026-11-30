import type { Insight } from "./types.ts";

/** Parses the (possibly still streaming) live insight. Never throws. */
export function parseInsight(raw: string): Insight {
  const s: Insight = { summary: "", evidence: [], ask: "", why: "", flag: "", skip: false };
  const text = raw.trim();
  if (/^SKIP\b/.test(text)) return { ...s, skip: true };
  let last: "summary" | "ask" | "why" | "flag" | "evidence" | null = null;
  for (const line of text.split("\n")) {
    const l = line.trim();
    if (!l) continue;
    const field = /^(SUMMARY|ASK|WHY|FLAG):\s*(.*)$/.exec(l);
    const evidence = /^[-*•]\s*\[\s*([+-])\s*([\w.-]+)\s*\]\s*(.*)$/.exec(l);
    if (field) {
      last = field[1]!.toLowerCase() as "summary" | "ask" | "why" | "flag";
      s[last] = field[2]!;
    } else if (evidence) {
      s.evidence.push({ polarity: evidence[1] as "+" | "-", competency: evidence[2]!, text: evidence[3]! });
      last = "evidence";
    } else if (last === "evidence") {
      s.evidence[s.evidence.length - 1]!.text += ` ${l}`;
    } else if (last) {
      s[last] += ` ${l}`;
    }
  }
  // "none" and similar mean no concern.
  if (/^(none|no|n\/a|-)\.?$/i.test(s.flag.trim())) s.flag = "";
  return s;
}

export interface Fenced {
  lang: string;
  code: string;
  /** False while the closing fence has not streamed in yet. */
  closed: boolean;
  before: string;
  after: string;
}

/** Extracts the first fenced block from streaming markdown, tolerating a missing closing fence. */
export function firstFence(raw: string): Fenced | null {
  const open = /```([\w+#-]*)[ \t]*\n/.exec(raw);
  if (!open) return null;
  const start = open.index + open[0].length;
  const end = raw.indexOf("\n```", start - 1);
  const closed = end >= 0;
  return {
    lang: open[1] || "text",
    code: closed ? raw.slice(start, end) : raw.slice(start),
    closed,
    before: raw.slice(0, open.index).trim(),
    after: closed ? raw.slice(end + 4).trim() : "",
  };
}
