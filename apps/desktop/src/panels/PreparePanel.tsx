import { guideInfo, guideQuestions } from "@coach/engine";
import { Check, Copy, FileText, FolderOpen, Save, Sparkles, Trash2 } from "lucide-react";
import { Choice } from "@/components/form";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { coach } from "../coach";
import { useT, type MessageKey } from "../i18n";
import { useStore } from "../store";

const STEPS: MessageKey[] = ["prepare.guide", "prepare.candidate", "prepare.review"];

function Stepper({ step, onStep }: { step: number; onStep: (step: number) => void }) {
  const t = useT();
  return (
    <ol className="stepper">
      {STEPS.map((label, i) => (
        <li key={label} className={i === step ? "current" : i < step ? "done" : ""}>
          <button onClick={() => onStep(i)} aria-current={i === step ? "step" : undefined}>
            <span className="step-num">{i < step ? <Check /> : i + 1}</span>
            {t(label)}
          </button>
        </li>
      ))}
    </ol>
  );
}

/** Saving the guide under a new id: how a new guide starts from an existing one. */
function SaveAs({ onDone }: { onDone: () => void }) {
  const [id, setId] = useState("");
  const t = useT();
  return (
    <form
      className="toolbar flush"
      onSubmit={(e) => {
        e.preventDefault();
        void coach.saveGuide(id).then(onDone);
      }}
    >
      <Input autoFocus className="h-8 min-w-0 flex-1 bg-well" value={id} onChange={(e) => setId(e.target.value)} placeholder={t("library.newIdPlaceholder")} />
      <Button size="sm" type="submit" disabled={!id.trim()}>
        {t("library.saveAs")}
      </Button>
      <Button size="sm" type="button" variant="ghost" onClick={onDone}>
        {t("library.cancel")}
      </Button>
    </form>
  );
}

/**
 * The guide, from the library: pick one, edit it, save it, or save a copy under a new id to start
 * another. Guides can extend a base guide (`extends: <id>`) to share scale, rules and integrity.
 */
function GuideStep() {
  const { guideSource, guideName, guideDirty, guide, guideError, library } = useStore();
  const [savingAs, setSavingAs] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const t = useT();
  const options = library.guides.map((g) => ({ value: g.name, label: g.name.replace(/\.(md|ya?ml)$/, "") }));
  const info = guideInfo(guideSource);
  return (
    <>
      <p className="hint-text">{t("prepare.guideHint")}</p>
      <div className="toolbar flush">
        <div className="w-56 flex-none">
          <Choice value={guideName} options={options} onChange={(name) => void coach.loadGuideFromLibrary(name)} placeholder={t("library.pick")} />
        </div>
        <Button size="sm" disabled={!guideDirty && !!guideName} onClick={() => void coach.saveGuide()} title={t("library.saveTitle", { path: library.path })}>
          <Save />
          {t("library.save")}
        </Button>
        <Button size="sm" variant="secondary" onClick={() => setSavingAs(true)}>
          <Copy />
          {t("library.duplicate")}
        </Button>
        <Button size="sm" variant="secondary" onClick={() => void coach.openGuide()}>
          <FolderOpen />
          {t("prepare.openGuide")}
        </Button>
        {guideName && (
          <Button
            size="sm"
            variant="ghost"
            className={confirmDelete ? "text-signal hover:text-signal" : ""}
            onClick={() => (confirmDelete ? void coach.deleteGuide(guideName).then(() => setConfirmDelete(false)) : setConfirmDelete(true))}
          >
            <Trash2 />
            {confirmDelete && t("library.deleteConfirm")}
          </Button>
        )}
      </div>
      {savingAs && <SaveAs onDone={() => setSavingAs(false)} />}
      {guideDirty && guideSource.trim() && <p className="muted">{t(guideName ? "library.unsaved" : "library.notInLibrary")}</p>}
      {info?.abstract && <p className="text-cue">{t("library.baseGuide")}</p>}
      {guide && (
        <p className="guide-ok">
          <Check />
          {t("prepare.guideValid", {
            title: guide.title,
            competencies: String(guide.competencies.length),
            sections: String(guide.sections.length),
            questions: String(guideQuestions(guide).length),
            minutes: String(guide.durationMinutes),
          })}
          {info?.extends && <span className="muted"> · {t("library.extends", { id: info.extends })}</span>}
        </p>
      )}
      {guideError && !info?.abstract && <pre className="guide-error">{guideError}</pre>}
      <Textarea
        className="min-h-56 flex-1 resize-none bg-well font-mono text-xs"
        spellCheck={false}
        value={guideSource}
        onChange={(e) => coach.setGuideSource(e.target.value)}
        placeholder={t("prepare.guidePlaceholder")}
      />
      <p className="muted text-xs">{t("library.where", { path: library.path })}</p>
    </>
  );
}

function CandidateStep() {
  const { candidateName, cv, jobOffer } = useStore();
  const t = useT();
  return (
    <>
      <label className="flex flex-col gap-1.5">
        <span className="label">{t("prepare.candidateName")}</span>
        <Input className="bg-well" value={candidateName} onChange={(e) => coach.setCandidate({ candidateName: e.target.value })} />
      </label>
      <label className="flex min-h-0 flex-1 flex-col">
        <span className="hint-text">{t("prepare.cvHint")}</span>
        <Textarea className="min-h-32 flex-1 resize-none bg-well" value={cv} onChange={(e) => coach.setCandidate({ cv: e.target.value })} placeholder={t("prepare.cvPlaceholder")} />
      </label>
      <div className="toolbar flush">
        <Button size="sm" variant="secondary" onClick={() => void coach.openCv()}>
          <FileText />
          {t("prepare.importCv")}
        </Button>
      </div>
      <label className="flex flex-col">
        <span className="hint-text">{t("prepare.offerHint")}</span>
        <Textarea className="min-h-20 resize-none bg-well" value={jobOffer} onChange={(e) => coach.setCandidate({ jobOffer: e.target.value })} placeholder={t("prepare.offerPlaceholder")} />
      </label>
    </>
  );
}

function List({ title, items }: { title: string; items: string[] }) {
  if (!items.length) return null;
  return (
    <div className="ctx-block">
      <span className="label">{title}</span>
      <ul>
        {items.map((item, i) => (
          <li key={i}>{item}</li>
        ))}
      </ul>
    </div>
  );
}

function ReviewStep() {
  const { guide, cv, brief, preparing, candidateName, config, meetingSupported } = useStore();
  const t = useT();
  const auto = meetingSupported && config.onMeeting === "listen" && !!config.deepgramKey;
  return (
    <>
      <dl className="review">
        <div>
          <dt>{t("prepare.guide")}</dt>
          <dd className={guide ? "" : "missing"}>{guide ? guide.title : t("prepare.missing")}</dd>
        </div>
        <div>
          <dt>{t("prepare.candidate")}</dt>
          <dd className={cv.trim() ? "" : "missing"}>{cv.trim() ? candidateName || t("prepare.cvProvided") : t("prepare.noCv")}</dd>
        </div>
      </dl>
      <div className="toolbar flush">
        <Button size="sm" variant="secondary" disabled={preparing || !cv.trim()} onClick={() => void coach.prepareBrief()}>
          <Sparkles />
          {t(preparing ? "prepare.reading" : brief ? "prepare.rereadCv" : "prepare.readCv")}
        </Button>
        {brief && (
          <Button size="sm" variant="ghost" className="text-signal hover:text-signal" onClick={() => coach.clearBrief()}>
            {t("prepare.clearBrief")}
          </Button>
        )}
      </div>
      {brief && (
        <>
          <p className="say">{brief.headline}</p>
          {brief.claims.length > 0 && (
            <div className="ctx-block">
              <span className="label">{t("prepare.claims")}</span>
              <ul>
                {brief.claims.map((c, i) => (
                  <li key={i}>
                    {c.claim} <span className="muted">→ {c.probe}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <List title={t("prepare.gaps")} items={brief.gaps} />
        </>
      )}
      {guide && <p className="muted">{t(auto ? "prepare.readyAuto" : "prepare.readyManual")}</p>}
    </>
  );
}

/** Preparation before the interview: the guide, the candidate, and a review. */
export function PreparePanel() {
  const [step, setStep] = useState(0);
  const t = useT();
  return (
    <section className="panel">
      <Stepper step={step} onStep={setStep} />
      <div className="scroll">
        {step === 0 && <GuideStep />}
        {step === 1 && <CandidateStep />}
        {step === 2 && <ReviewStep />}
      </div>
      <div className="toolbar">
        {step > 0 && (
          <Button size="sm" variant="secondary" onClick={() => setStep(step - 1)}>
            {t("prepare.back")}
          </Button>
        )}
        <span className="spacer" />
        {step < 2 && (
          <Button size="sm" onClick={() => setStep(step + 1)}>
            {t("prepare.next")}
          </Button>
        )}
      </div>
    </section>
  );
}
