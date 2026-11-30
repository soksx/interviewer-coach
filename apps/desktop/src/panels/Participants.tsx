import type { Participant, Role } from "@coach/engine";
import { Mic, Phone } from "lucide-react";
import { useState } from "react";
import { Choice } from "@/components/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { coach } from "../coach";
import { useT, type MessageKey } from "../i18n";
import { useStore } from "../store";

export const ROLE_LABEL: Record<Role, MessageKey> = {
  interviewer: "role.interviewer",
  candidate: "role.candidate",
  observer: "role.observer",
  unassigned: "role.unassigned",
};

const ROLES: Role[] = ["candidate", "interviewer", "observer"];

/** Name and role of one voice. A new voice nobody has identified opens straight into this. */
function Editor({ p, others, onDone }: { p: Participant; others: Participant[]; onDone: () => void }) {
  const t = useT();
  const [name, setName] = useState(p.confirmed ? p.name : "");
  const [role, setRole] = useState<Role>(p.role === "unassigned" ? "interviewer" : p.role);
  // Someone already known on the call: the same person, given a second voice number.
  const sameAs = others.filter((o) => o.source === p.source);
  const suggested = others.find((o) => o.id === p.suggestion);
  return (
    <form
      className="voice-editor"
      onSubmit={(e) => {
        e.preventDefault();
        coach.setParticipant(p.id, { name: name.trim() || p.name, role });
        onDone();
      }}
    >
      {p.sample && <p className="muted truncate">“{p.sample}”</p>}
      {suggested && (
        <div className="flex items-center gap-2">
          <span className="text-cue">{t("voices.probably", { name: suggested.name })}</span>
          <Button
            size="sm"
            type="button"
            onClick={() => {
              coach.mergeParticipant(p.id, suggested.id);
              onDone();
            }}
          >
            {t("voices.sameAs", { name: suggested.name })}
          </Button>
        </div>
      )}
      <div className="flex gap-2">
        <Input autoFocus className="h-8 min-w-0 flex-1 bg-well" value={name} onChange={(e) => setName(e.target.value)} placeholder={t("voices.namePlaceholder")} />
        <div className="w-36 flex-none">
          <Choice value={role} options={ROLES.map((r) => ({ value: r, label: t(ROLE_LABEL[r]) }))} onChange={(v) => setRole(v as Role)} />
        </div>
        <Button size="sm" type="submit">
          {t("voices.save")}
        </Button>
      </div>
      {sameAs.length > 0 && (
        <div className="flex items-center gap-2">
          <span className="muted">{t("voices.orSamePerson")}</span>
          <div className="w-44 flex-none">
            <Choice
              value=""
              placeholder={t("voices.pickPerson")}
              options={sameAs.map((o) => ({ value: o.id, label: `${o.name} · ${t(ROLE_LABEL[o.role])}` }))}
              onChange={(into) => {
                coach.mergeParticipant(p.id, into);
                onDone();
              }}
            />
          </div>
        </div>
      )}
    </form>
  );
}

/**
 * Everyone heard so far. Diarization tells voices apart; you say who they are. The candidate's
 * answers drive insights, interviewers' questions drive the plan, observers are only transcribed.
 */
export function Participants() {
  // Voices merged into someone else are that person now.
  const participants = useStore((s) => s.participants).filter((p) => !p.mergedInto);
  const t = useT();
  const [editing, setEditing] = useState<string | null>(null);
  // A voice nobody has identified asks for a name first.
  const open = editing ?? participants.find((p) => p.role === "unassigned")?.id ?? null;
  if (!participants.length) return null;
  const current = participants.find((p) => p.id === open);
  return (
    <section className="voices">
      <div className="flex flex-wrap gap-1.5">
        {participants.map((p) => (
          <button key={p.id} className={cn("voice", p.role, p.id === open && "open")} onClick={() => setEditing(p.id === open ? null : p.id)} title={t("voices.editTitle")}>
            {p.source === "mic" ? <Mic /> : <Phone />}
            <span className="font-medium">{p.name}</span>
            <span className="voice-role">{t(ROLE_LABEL[p.role])}</span>
          </button>
        ))}
      </div>
      {current && (
        <>
          {current.role === "unassigned" && <p className="text-cue">{t("voices.newVoice")}</p>}
          <Editor key={current.id} p={current} others={participants.filter((o) => o.id !== current.id)} onDone={() => setEditing(null)} />
        </>
      )}
    </section>
  );
}
