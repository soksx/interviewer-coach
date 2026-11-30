import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  CodeTracker,
  DEFAULT_REPORT_TEMPLATE,
  dominantSpeaker,
  guideInfo,
  parseReportTemplate,
  renderReport,
  renderTemplate,
  TemplateError,
  diffCode,
  GuideError,
  guideQuestions,
  InterviewSession,
  isQuestionLike,
  judgePaste,
  MockLLM,
  NO_SCREEN,
  overallScore,
  parseGuide,
  parseInsight,
  PlanTracker,
  renderGuide,
  type CoachEvent,
  type ScreenObservation,
} from "../src/index.ts";

const guideFile = (id: string) => readFileSync(new URL(`../../../guides/${id}.md`, import.meta.url), "utf8");
const GUIDE_SOURCE = guideFile("backend-senior");
const guide = parseGuide(GUIDE_SOURCE, guideFile);

// ---- guide ----------------------------------------------------------------------

test("reads a guide from Markdown with YAML front matter", () => {
  expect(guide.id).toBe("backend-senior");
  expect(guide.competencies.map((c) => c.id)).toEqual(["problem-solving", "coding", "system-design", "ownership"]);
  expect(guide.sections[1]!.exercise?.kind).toBe("code");
  // Question ids default to "<section>.<n>".
  expect(guideQuestions(guide)[0]!.id).toBe("intro.1");
  // The Markdown body becomes the notes; a base guide's notes come first.
  expect(guide.notes).toContain("public API gateway");
  expect(guide.notes.indexOf("Shared notes")).toBeLessThan(guide.notes.indexOf("public API gateway"));
  // Inherited from base-technical.
  expect(guide.scale.labels).toEqual(["Strong no", "Lean no", "Lean yes", "Strong yes"]);
  expect(guide.rules.length).toBeGreaterThan(2);
  expect(guide.language).toBe("en");
  expect(renderGuide(guide)).toContain("Reference (never reveal)");
});

test("reads a plain YAML guide and fills in defaults", () => {
  const g = parseGuide(`id: x\ntitle: X\ncompetencies: [{id: a, name: A}]\nsections: [{id: s, title: S, minutes: 5, questions: [{ask: Why?}]}]`);
  expect(g.durationMinutes).toBe(60);
  expect(g.competencies[0]!.weight).toBe(1);
  expect(g.scale).toEqual({ min: 1, max: 4, labels: [] });
});

test("rejects a guide with unknown competencies or a broken scale, naming each problem", () => {
  const bad = `---
id: x
title: X
scale: { min: 1, max: 4, labels: [a, b] }
competencies: [{id: a, name: A}]
sections: [{id: s, title: S, minutes: 5, questions: [{ask: Why?, competencies: [nope]}]}]
---`;
  try {
    parseGuide(bad);
    throw new Error("should have failed");
  } catch (e) {
    expect(e).toBeInstanceOf(GuideError);
    const issues = (e as GuideError).issues.join("\n");
    expect(issues).toContain('unknown competency "nope"');
    expect(issues).toContain("scale.labels");
  }
  expect(() => parseGuide("---\nid: x\n---\n")).toThrow(GuideError);
});

test("extends: objects merge, lists are replaced, cycles and missing bases are errors", () => {
  const files: Record<string, string> = {
    base: `id: base\nabstract: true\nscale: {min: 1, max: 5}\nrules: [a, b]\nintegrity: {allowed: [docs], watchFor: [x]}`,
    child: `id: child\nextends: base\ntitle: C\nrules: [c]\nintegrity: {allowed: [docs, google]}\ncompetencies: [{id: k, name: K}]\nsections: [{id: s, title: S, minutes: 5}]`,
    loop: `id: loop\nextends: loop2`,
    loop2: `id: loop2\nextends: loop`,
  };
  const g = parseGuide(files.child!, (id) => files[id]);
  expect(g.scale.max).toBe(5);
  expect(g.rules).toEqual(["c"]);
  expect(g.integrity).toEqual({ allowed: ["docs", "google"], watchFor: ["x"] });
  expect(() => parseGuide(files.loop!, (id) => files[id])).toThrow(/circular/);
  expect(() => parseGuide(files.child!)).toThrow(/not found/);
  expect(guideInfo(files.base!)).toEqual({ id: "base", title: "base", abstract: true, extends: null });
});

// ---- report templates ----------------------------------------------------------

test("renders the Mustache subset used by report templates", () => {
  const out = renderTemplate("# {{a.b}}\n{{#list}}\n- {{name}} of {{owner}}\n{{/list}}\n{{^none}}\nempty\n{{/none}}\n{{#flag}}yes{{/flag}}{{#zero}}no{{/zero}}", {
    a: { b: "T" },
    owner: "me",
    list: [{ name: "x" }, { name: "y" }],
    none: [],
    flag: true,
    zero: 0,
  });
  expect(out).toBe("# T\n- x of me\n- y of me\nempty\nyes\n");
  expect(() => renderTemplate("{{#a}}x", {})).toThrow(TemplateError);
  expect(() => renderTemplate("{{#a}}x{{/b}}", {})).toThrow(TemplateError);
  expect(() => parseReportTemplate("no front matter")).toThrow(TemplateError);
  expect(parseReportTemplate(DEFAULT_REPORT_TEMPLATE).sections.map((x) => x.id)).toEqual(["committee"]);
});

// ---- voices -------------------------------------------------------------------

test("diarization: the dominant voice of a segment", () => {
  expect(dominantSpeaker([{ speaker: 1 }, { speaker: 0 }, { speaker: 1 }])).toBe(1);
  expect(dominantSpeaker([{}, {}])).toBeUndefined();
});

test("voices get default roles, can be named and reassigned, and earlier turns follow", async () => {
  const events: CoachEvent[] = [];
  const session = new InterviewSession(new MockLLM(0), (e) => events.push(e), guide, { insightDebounceMs: 0 });
  session.start();
  // A co-interviewer on the call (voice 1) asks a planned question before anyone has said who they are.
  session.heardFinal("call", "Tell me about an incident you were part of. What happened and what changed afterwards?", true, 1);
  expect(session.participants.get("call:1")).toMatchObject({ role: "unassigned", name: "Voice 2" });
  expect(session.plan.state(0).sections[0]!.questions[1]!.askedAt).toBeNull();
  // The candidate (voice 0 on the call) answers.
  session.heardFinal("call", "We had an outage and I led the postmortem.", true, 0);
  expect(session.participants.get("call:0")!.role).toBe("candidate");

  session.setParticipant("call:1", { name: "Marta", role: "interviewer" });
  expect(session.turns[0]!.speaker).toBe("interviewer");
  // The question now counts as asked.
  expect(session.plan.state(0).sections[0]!.questions[1]!.askedAt).not.toBeNull();
  expect(events.some((e) => e.type === "turns")).toBe(true);
  expect(session.reportInput()).toContain("Interviewer (Marta): Tell me about an incident");

  // An observer is transcribed but never commented on.
  session.setParticipant("call:0", { role: "observer" });
  session.heardFinal("call", "I am just shadowing this interview today to learn how the team runs it, carry on please.", true, 0);
  await session.idle();
  expect(events.some((e) => e.type === "insight")).toBe(false);
});

// ---- plan -----------------------------------------------------------------------

test("follows the plan from what the interviewer says", () => {
  const plan = new PlanTracker(guide);
  expect(plan.state(0).next?.id).toBe("intro.1");
  // Paraphrased, with filler: still the planned question.
  const q = plan.interviewerSaid("Okay so, walk me through a system you owned in production, and the hardest decision you made", 60_000);
  expect(q?.id).toBe("intro.1");
  expect(plan.state(60_000).next?.id).toBe("intro.2");
  // Small talk matches nothing.
  expect(plan.interviewerSaid("Great, thanks, can you hear me well?", 70_000)).toBeNull();
  // A question from a later section moves the plan there.
  plan.interviewerSaid("Where does the state live, and what happens when that store is slow or down?", 600_000);
  expect(plan.currentSection).toBe("design");
  const s = plan.state(700_000);
  expect(s.sections.find((x) => x.id === "intro")!.spentMs).toBe(600_000);
  expect(s.sections.find((x) => x.id === "design")!.spentMs).toBe(100_000);
});

test("moves on to the next section when the current one is over time", () => {
  const plan = new PlanTracker(guide);
  const s = plan.state(11 * 60_000);
  expect(s.overTime).toBe(true);
  expect(s.next?.sectionId).toBe("coding");
});

// ---- insight parsing --------------------------------------------------------------

test("parses a live insight, also while it is still streaming", () => {
  const full = `SUMMARY: Chose a deque per user; clear on eviction.
- [+problem-solving] Named sliding window and deque before coding.
- [-coding] Forgot to remove empty users.
ASK: Millions of mostly idle users: what happens to memory?
WHY: Prepared twist; tests ownership of the design.
FLAG: Answer read like a list; ask them to trace an example.`;
  const s = parseInsight(full);
  expect(s.evidence).toEqual([
    { polarity: "+", competency: "problem-solving", text: "Named sliding window and deque before coding." },
    { polarity: "-", competency: "coding", text: "Forgot to remove empty users." },
  ]);
  expect(s.ask).toContain("idle users");
  expect(s.flag).toContain("trace an example");
  expect(parseInsight(full.slice(0, 32)).summary).toBe("Chose a deque per user;");
  expect(parseInsight("SKIP").skip).toBe(true);
  expect(parseInsight("SUMMARY: ok\nFLAG: none").flag).toBe("");
});

// ---- code tracking ------------------------------------------------------------------

test("tells typing from a pasted block", () => {
  const tracker = new CodeTracker();
  const typed = ["def allow(user, ts):", "    q = log[user]"];
  tracker.observe(0, "rate limiter", "python", typed.join("\n"));
  const step = tracker.observe(20_000, "rate limiter", "python", [...typed, "    while q and q[0] <= ts - W:"].join("\n"))!;
  expect(step.added).toBe(1);
  expect(judgePaste(step).burst).toBe(false);

  const block = Array.from({ length: 20 }, (_, i) => `    value_${i} = compute_something_long(argument_${i}, other)`);
  const paste = tracker.observe(28_000, "rate limiter", "python", [...typed, "    while q and q[0] <= ts - W:", ...block].join("\n"))!;
  expect(paste.added).toBe(20);
  expect(judgePaste(paste).burst).toBe(true);
  // An unchanged screen is not a new snapshot.
  expect(tracker.observe(30_000, "rate limiter", "python", [...typed, "    while q and q[0] <= ts - W:", ...block].join("\n"))).toBeNull();
});

test("a block appearing after the code sat unchanged is timed from the last read, not the last change", () => {
  const tracker = new CodeTracker();
  tracker.observe(0, "t", "python", "class A:\n    pass");
  // Read again 90 s later: unchanged.
  expect(tracker.observe(90_000, "t", "python", "class A:\n    pass")).toBeNull();
  const block = Array.from({ length: 16 }, (_, i) => `    def method_${i}(self, value): return compute(value, ${i})`);
  const jump = tracker.observe(98_000, "t", "python", ["class A:", "    pass", ...block].join("\n"))!;
  expect(jump.sincePrevMs).toBe(8000);
  expect(judgePaste(jump).burst).toBe(true);
});

test("scrolling is not a paste", () => {
  const a = Array.from({ length: 30 }, (_, i) => `line_${i} = ${i}`);
  const b = Array.from({ length: 30 }, (_, i) => `line_${i + 25} = ${i + 25}`);
  const d = diffCode(a.join("\n"), b.join("\n"));
  expect(d.removed).toBe(25);
  expect(judgePaste({ at: 5000, title: "t", language: "py", text: "", lines: 30, ...d, sincePrevMs: 5000 }).burst).toBe(false);
});

// ---- session --------------------------------------------------------------------

function screen(patch: Partial<ScreenObservation>): ScreenObservation {
  return { ...NO_SCREEN, shared: true, ...patch };
}

test("a live interview: roles, plan, insight, screen, integrity and report", async () => {
  const llm = new MockLLM(0);
  llm.insight = `SUMMARY: Owned the payments gateway; picked Kafka over SQS.
- [+ownership] Described their own decision and the trade-off.
- [+unknown-competency] Ignored: not in the guide.
ASK: How did you know it was working in production?
WHY: Prepared follow-up.
FLAG: Long silence then a very polished answer; ask for a concrete number.`;
  const events: CoachEvent[] = [];
  let now = 1_000_000;
  const session = new InterviewSession(llm, (e) => events.push(e), guide, { now: () => now, insightDebounceMs: 0 });
  session.start();

  // You (microphone) ask the first planned question.
  session.interviewerFinal("Walk me through a system you owned in production and the hardest decision you made on it.", true);
  // The candidate (call audio) answers after a pause.
  now += 8000;
  session.candidatePartial("So at my last job");
  session.candidateFinal("So at my last job I owned the payments gateway, and the hardest decision was moving from SQS to Kafka for ordering.", true);
  await new Promise((r) => setTimeout(r, 5));

  const insight = events.filter((e) => e.type === "insight").at(-1);
  expect(insight?.type === "insight" && insight.done && insight.insight.ask).toContain("working in production");
  const plan = session.plan.state(session.now());
  expect(plan.sections[0]!.questions[0]!.askedAt).toBe(0);
  expect(plan.competencies.find((c) => c.id === "ownership")!.positive).toBe(1);
  expect(session.plan.evidence).toHaveLength(1);
  expect(session.signals.map((s) => s.source)).toEqual(["conversation"]);
  // The model saw the guide (cached context) and the answer with its speaker.
  const req = llm.requests.at(-1)!;
  expect(req.context).toContain("<interview_guide>");
  expect(req.user).toContain("Candidate: So at my last job");

  // The candidate shares a coding pad; the plan follows to the coding section.
  now += 60_000;
  llm.screen = screen({ kind: "code", title: "Rate limiter", activity: "Typing a function", code: { language: "python", text: "def allow(user, ts):\n    pass" } });
  await session.observeScreen({ mediaType: "image/jpeg", base64: "" });
  expect(session.plan.currentSection).toBe("coding");
  expect(events.some((e) => e.type === "code")).toBe(true);

  // An AI chat appears on the shared screen: one strong signal, not repeated on the next read.
  now += 5000;
  llm.screen = screen({ kind: "code", title: "Rate limiter", activity: "Typing", code: { language: "python", text: "def allow(user, ts):\n    pass" }, integrity: ["ChatGPT chat panel open next to the editor"] });
  await session.observeScreen({ mediaType: "image/jpeg", base64: "" });
  await session.observeScreen({ mediaType: "image/jpeg", base64: "" });
  const strong = session.signals.filter((s) => s.source === "screen");
  expect(strong).toHaveLength(1);
  expect(strong[0]!.severity).toBe("strong");

  // Only video tiles: not a shared screen, nothing recorded.
  llm.screen = NO_SCREEN;
  await session.observeScreen({ mediaType: "image/jpeg", base64: "" });
  expect(session.screens).toHaveLength(3);

  session.note("Explained the deque clearly when asked.");
  const input = session.reportInput();
  expect(input).toContain("[00:00] Interviewer: Walk me through");
  expect(input).toContain("ChatGPT chat panel");
  expect(input).toContain("Explained the deque clearly");

  const report = await session.report(DEFAULT_REPORT_TEMPLATE);
  expect(report.competencies.map((c) => c.id)).toEqual(guide.competencies.map((c) => c.id));
  // The template asked for its own section, and the model wrote it.
  expect(report.sections).toEqual([{ id: "committee", text: "Demo mode." }]);
  const md = renderReport(report, guide, { candidate: "Ana", date: "2026-11-30", durationMs: session.now() });
  expect(md).toContain("# Senior Backend Engineer, technical interview: Ana");
  expect(md).toContain("Insufficient evidence");
  expect(md).toContain("| Problem solving | 3 | not assessed | low |");
  // A custom template.
  const custom = `---\nid: short\nname: Short\n---\n{{candidate}}: {{decision}}{{#competencies}} · {{name}} {{score}}{{/competencies}}`;
  expect(renderReport(report, guide, { candidate: "Ana", date: "", durationMs: 0 }, custom)).toStartWith("Ana: Insufficient evidence · Problem solving not assessed");

  // After the report, nothing of the interview is kept.
  session.forget();
  expect(session.turns).toHaveLength(0);
  expect(session.reportInput()).not.toContain("Walk me through");
});

test("short replies do not trigger an insight", async () => {
  const llm = new MockLLM(0);
  const events: CoachEvent[] = [];
  const session = new InterviewSession(llm, (e) => events.push(e), guide, { insightDebounceMs: 0 });
  session.start();
  session.interviewerFinal("Can you hear me?", true);
  session.candidateFinal("Yes, perfectly.", true);
  await new Promise((r) => setTimeout(r, 5));
  expect(events.some((e) => e.type === "insight")).toBe(false);
});

test("overall score is the weighted average of scored competencies", () => {
  const report = {
    competencies: [
      { id: "problem-solving", score: 4 },
      { id: "coding", score: 2 },
      { id: "system-design", score: null },
    ],
  } as Parameters<typeof overallScore>[0];
  // (4*3 + 2*2) / 5
  expect(overallScore(report, guide)).toBe(3.2);
});

test("detects interviewer questions", () => {
  expect(isQuestionLike("How would you scale it to fifty servers?")).toBe(true);
  expect(isQuestionLike("Cuéntame sobre tu experiencia con Kubernetes")).toBe(true);
  expect(isQuestionLike("Sounds good")).toBe(false);
});
