import { InterviewSession, type CoachEvent, type LLM } from "@coach/engine";
import { loadGuide, screen, type Scenario } from "./scenario.ts";

/** Speaking pace used to spread a line over time: about 150 words a minute. */
const MS_PER_WORD = 400;

export interface Replay {
  session: InterviewSession;
  events: CoachEvent[];
  /** Candidate answers in order, with the insight that followed each (if any). */
  answers: { text: string; at: number; insightIds: string[] }[];
}

/**
 * Plays a scenario through a real InterviewSession on a fake clock. Each line starts at its time
 * (first words, as a partial) and is finalised once it has been spoken, about 150 words a minute;
 * lines may overlap, as an echo overlaps the speech it repeats. A line is cut short when the same
 * person speaks again. With a live model, every insight is awaited before the clock moves on, so
 * it sees the interview as it was.
 */
export async function replay(scenario: Scenario, llm: LLM): Promise<Replay> {
  let now = 0;
  const events: CoachEvent[] = [];
  const guide = loadGuide(scenario.guide);
  const session = new InterviewSession(llm, (e) => events.push(e), guide, {
    now: () => now,
    insightDebounceMs: 0,
    participants: scenario.participants,
  });
  session.start();
  const answers: Replay["answers"] = [];

  type Say = Extract<Scenario["timeline"][number], { say: unknown }>;
  type Action = { at: number; order: number; run: () => Promise<void> | void };
  const actions: Action[] = [];
  const timeline = scenario.timeline;
  timeline.forEach((e, i) => {
    if (!("say" in e)) {
      actions.push({
        at: e.at,
        order: i,
        run: () => {
          if ("screen" in e) session.recordScreen(now, screen(e.screen));
          else if ("merge" in e) session.mergeParticipant(e.merge.from, e.merge.into);
          else if ("assign" in e) session.setParticipant(e.assign.id, { name: e.assign.name, role: e.assign.role });
          else session.note(e.note);
        },
      });
      return;
    }
    const { source, voice, text } = (e as Say).say;
    // The same voice speaking again ends this line.
    const nextSame = timeline.slice(i + 1).find((x) => "say" in x && x.say.source === source && (x.say.voice ?? 0) === (voice ?? 0));
    const end = Math.min(e.at + text.split(/\s+/).length * MS_PER_WORD, (nextSame?.at ?? Infinity) - 200);
    // Interim results every 2 s, growing, as streaming speech-to-text sends them.
    const words = text.split(/\s+/);
    for (let t = e.at; t < end; t += 2000) {
      const said = words.slice(0, Math.max(3, Math.floor((t - e.at) / MS_PER_WORD))).join(" ");
      actions.push({ at: t, order: i, run: () => session.heardPartial(source, said, voice) });
    }
    actions.push({
      at: end,
      order: i,
      run: async () => {
        const before = events.length;
        session.heardFinal(source, text, true, voice);
        await session.idle();
        const p = session.participants.get(`${source}:${voice ?? 0}`);
        if (p?.role === "candidate" && source === "call") {
          const ids = events.slice(before).flatMap((x) => (x.type === "insight" && x.done && !x.insight.skip ? [x.id] : []));
          answers.push({ text, at: e.at, insightIds: ids });
        }
      },
    });
  });
  actions.sort((a, b) => a.at - b.at || a.order - b.order);
  for (const a of actions) {
    now = a.at;
    await a.run();
  }
  return { session, events, answers };
}
