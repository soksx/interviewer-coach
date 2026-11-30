import { clock, type IntegritySignal } from "@coach/engine";
import { Camera, MessageSquareText } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { coach } from "../coach";
import { useT } from "../i18n";
import { shortcutLabel } from "../platform";
import { useStore, type InsightItem } from "../store";
import { Participants } from "./Participants";

function competencyName(id: string): string {
  return useStore.getState().guide?.competencies.find((c) => c.id === id)?.name ?? id;
}

/** The one thing to read right now: what the answer showed and what to ask next. */
function Current({ item }: { item: InsightItem }) {
  const t = useT();
  const s = item.insight;
  return (
    // Keyed by insight so a new one replays the entrance, and only then.
    <article className="answer" key={item.id}>
      <p className="asked">
        <span className="kind">{clock(item.at)}</span>
        <span className="question">{s.summary || t("common.thinking")}</span>
        {item.timing && (
          <span className="timing" title={item.timing.model}>
            {Math.round(item.timing.ttftMs)} ms
          </span>
        )}
      </p>
      {s.ask && (
        <>
          <p className="say">
            <span className="text-cue">{t("live.ask")}</span> {s.ask}
          </p>
          {s.why && <p className="muted -mt-1.5 mb-2.5">{s.why}</p>}
        </>
      )}
      {s.evidence.length > 0 && (
        <ul className="evidence">
          {s.evidence.map((e, i) => (
            <li key={i} className={e.polarity === "+" ? "pro" : "con"}>
              <span className="competency">
                {e.polarity === "+" ? "+" : "−"} {competencyName(e.competency)}
              </span>
              {e.text}
            </li>
          ))}
        </ul>
      )}
      {s.flag && <p className="note flag">{s.flag}</p>}
    </article>
  );
}

/** Before the first comment: the planned question, so there is always something to ask. */
function Planned() {
  const plan = useStore((s) => s.plan);
  const t = useT();
  if (!plan?.next) return null;
  return (
    <article className="answer">
      <p className="asked">
        <span className="kind">{t("live.planned")}</span>
        <span className="question">{plan.sections.find((s) => s.id === plan.next!.sectionId)?.title}</span>
      </p>
      <p className="say">
        <span className="text-cue">{t("live.ask")}</span> {plan.next.ask}
      </p>
    </article>
  );
}

function Signal({ signal }: { signal: IntegritySignal }) {
  const t = useT();
  return (
    <li className={cn("signal", signal.severity)}>
      <span className="signal-head">
        {clock(signal.at)} · {t(`signal.${signal.source}`)}
      </span>
      {signal.detail}
      {signal.verify && <span className="verify">{signal.verify}</span>}
    </li>
  );
}

/** Earlier comments, one line each so they never compete with the current one. */
function Earlier({ items }: { items: InsightItem[] }) {
  const t = useT();
  if (!items.length) return null;
  return (
    <section className="earlier">
      <h4>{t("live.earlier")}</h4>
      <ul>
        {items.map((item) => (
          <li key={item.id}>
            <span className="earlier-q">
              {clock(item.at)} {item.insight.summary}
            </span>
            <span className="earlier-a">{item.insight.ask}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function NoteBox() {
  const [text, setText] = useState("");
  const t = useT();
  const started = useStore((s) => s.started);
  return (
    <form
      className="toolbar"
      onSubmit={(e) => {
        e.preventDefault();
        coach.note(text);
        setText("");
      }}
    >
      <Input className="h-8 min-w-0 flex-1 bg-well" value={text} onChange={(e) => setText(e.target.value)} placeholder={t("live.notePlaceholder")} disabled={!started} />
      <Button type="button" size="sm" variant="secondary" disabled={!started} onClick={() => coach.comment()} title={t("live.commentTitle")}>
        <MessageSquareText />
        {t("live.comment")}
      </Button>
      <Button type="button" size="sm" variant="secondary" disabled={!started} onClick={() => void coach.snapshot()} title={t("live.snapshotTitle", { keys: shortcutLabel("snapshot", t) })}>
        <Camera />
      </Button>
    </form>
  );
}

/** What each voice is saying right now; the two most recent speakers. */
function Captions() {
  const { captions, participants, turns } = useStore();
  const recent = [...new Set([...turns.slice(-6).map((x) => x.who).reverse(), ...Object.keys(captions).filter((k) => captions[k])])]
    .sort((a, b) => Number(!captions[a]) - Number(!captions[b]))
    .slice(0, 2);
  const shown = recent.length ? recent : participants.slice(0, 2).map((p) => p.id);
  return (
    <div className="captions">
      {shown.map((who) => {
        const p = participants.find((x) => x.id === who);
        const last = [...turns].reverse().find((x) => x.who === who)?.text;
        return (
          <p key={who}>
            <b>{p?.name ?? who}</b> {captions[who] || last || "…"}
          </p>
        );
      })}
    </div>
  );
}

export function LivePanel() {
  const { insights, listening, started, demo, signals, notes } = useStore();
  const t = useT();
  const attention = signals.filter((s) => s.severity !== "info").slice(-3).reverse();
  return (
    <section className="panel">
      {listening && <Captions />}
      <div className="scroll">
        <Participants />
        {attention.length > 0 && (
          <ul className="signals">
            {attention.map((s) => (
              <Signal key={s.id} signal={s} />
            ))}
          </ul>
        )}
        {insights[0] ? <Current item={insights[0]} /> : started ? <Planned /> : null}
        {!started && (
          <p className="empty">
            {demo ? `${t("live.emptyDemo")} ` : ""}
            {t("live.empty")}
          </p>
        )}
        <Earlier items={insights.slice(1, 8)} />
        {notes.length > 0 && <p className="muted">{t("live.notes", { count: String(notes.length) })}</p>}
      </div>
      <NoteBox />
    </section>
  );
}
