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
 * Plays a scenario through a real InterviewSession on a fake clock: each line starts at its time
 * (first words) and is finalised once it has been spoken, before the next event. With a live
 * model, every insight is awaited before the clock moves on, so it sees the interview as it was.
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

  const timeline = scenario.timeline;
  for (let i = 0; i < timeline.length; i++) {
    const e = timeline[i]!;
    const next = timeline[i + 1]?.at ?? e.at + 60_000;
    now = e.at;
    if ("say" in e) {
      const { source, voice, text } = e.say;
      session.heardPartial(source, text.split(" ").slice(0, 3).join(" "), voice);
      now = Math.min(e.at + text.split(/\s+/).length * MS_PER_WORD, next - 200);
      const before = events.length;
      session.heardFinal(source, text, true, voice);
      await session.idle();
      const p = session.participants.get(`${source}:${voice ?? 0}`);
      if (p?.role === "candidate") {
        const ids = events.slice(before).flatMap((x) => (x.type === "insight" && x.done && !x.insight.skip ? [x.id] : []));
        answers.push({ text, at: e.at, insightIds: ids });
      }
    } else if ("screen" in e) {
      session.recordScreen(now, screen(e.screen));
    } else if ("assign" in e) {
      session.setParticipant(e.assign.id, { name: e.assign.name, role: e.assign.role });
    } else {
      session.note(e.note);
    }
  }
  return { session, events, answers };
}
