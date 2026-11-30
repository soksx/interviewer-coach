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
function Editor({ p, onDone }: { p: Participant; onDone: () => void }) {
  const t = useT();
  const [name, setName] = useState(p.confirmed ? p.name : "");
  const [role, setRole] = useState<Role>(p.role === "unassigned" ? "interviewer" : p.role);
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
      <div className="flex gap-2">
        <Input autoFocus className="h-8 min-w-0 flex-1 bg-well" value={name} onChange={(e) => setName(e.target.value)} placeholder={t("voices.namePlaceholder")} />
        <div className="w-36 flex-none">
          <Choice value={role} options={ROLES.map((r) => ({ value: r, label: t(ROLE_LABEL[r]) }))} onChange={(v) => setRole(v as Role)} />
        </div>
        <Button size="sm" type="submit">
          {t("voices.save")}
        </Button>
      </div>
    </form>
  );
}

/**
 * Everyone heard so far. Diarization tells voices apart; you say who they are. The candidate's
 * answers drive insights, interviewers' questions drive the plan, observers are only transcribed.
 */
export function Participants() {
  const participants = useStore((s) => s.participants);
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
          <Editor key={current.id} p={current} onDone={() => setEditing(null)} />
        </>
      )}
    </section>
  );
}
