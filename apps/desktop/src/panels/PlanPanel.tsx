import { clock } from "@coach/engine";
import { Check } from "lucide-react";
import { cn } from "@/lib/utils";
import { coach } from "../coach";
import { useT } from "../i18n";
import { useStore } from "../store";

/** The guide as a checklist: where the interview is, what was asked, how time and evidence are going. */
export function PlanPanel() {
  const { plan, guide, started } = useStore();
  const t = useT();
  if (!guide) return <p className="empty">{t("plan.noGuide")}</p>;

  const sections = plan?.sections ?? guide.sections.map((s) => ({ id: s.id, title: s.title, plannedMs: s.minutes * 60_000, spentMs: 0, questions: s.questions.map((q) => ({ id: q.id!, ask: q.ask, askedAt: null })) }));
  const current = plan?.currentSection ?? guide.sections[0]!.id;

  return (
    <section className="panel">
      <div className="toolbar border-b">
        <strong>{guide.title}</strong>
        <span className="spacer" />
        <span className="muted tabular-nums">
          {clock(plan?.elapsedMs ?? 0)} / {clock(guide.durationMinutes * 60_000)}
        </span>
      </div>
      <div className="scroll">
        {sections.map((s) => {
          const exercise = guide.sections.find((g) => g.id === s.id)?.exercise;
          const ratio = Math.min(1, s.spentMs / s.plannedMs);
          const over = s.spentMs > s.plannedMs;
          return (
            <section key={s.id} className={cn("plan-section", s.id === current && "current")}>
              <button className="plan-head" disabled={!started} onClick={() => coach.moveTo(s.id)} title={t("plan.moveHere")}>
                <span className="font-semibold">{s.title}</span>
                {exercise && <span className="chip">{t(exercise.kind === "code" ? "plan.codeExercise" : "plan.designExercise")}</span>}
                <span className="spacer" />
                <span className={cn("muted tabular-nums", over && "text-signal")}>
                  {clock(s.spentMs)} / {clock(s.plannedMs)}
                </span>
              </button>
              <div className="time-bar">
                <span className={over ? "over" : ""} style={{ width: `${ratio * 100}%` }} />
              </div>
              <ul className="plan-questions">
                {s.questions.map((q) => (
                  <li key={q.id} className={q.askedAt !== null ? "asked" : ""}>
                    <button disabled={!started || q.askedAt !== null} onClick={() => coach.markAsked(q.id)} title={t("plan.markAsked")}>
                      <span className="tick">{q.askedAt !== null && <Check />}</span>
                      <span className="min-w-0 flex-1">{q.ask}</span>
                      {q.askedAt !== null && <span className="muted tabular-nums">{clock(q.askedAt)}</span>}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
        <section className="ctx-block">
          <span className="label">{t("plan.evidence")}</span>
          <ul className="coverage">
            {(plan?.competencies ?? guide.competencies.map((c) => ({ id: c.id, name: c.name, positive: 0, negative: 0 }))).map((c) => (
              <li key={c.id} className={c.positive + c.negative === 0 ? "thin" : ""}>
                <span className="min-w-0 flex-1">{c.name}</span>
                <span className="text-said tabular-nums">+{c.positive}</span>
                <span className="text-signal tabular-nums">−{c.negative}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </section>
  );
}
