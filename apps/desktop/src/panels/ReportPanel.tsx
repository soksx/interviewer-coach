import { DEFAULT_REPORT_TEMPLATE } from "@coach/engine";
import DOMPurify from "dompurify";
import { marked } from "marked";
import { Check, Copy, Download, FileText, PencilLine, RotateCcw } from "lucide-react";
import { useMemo, useState } from "react";
import { Choice } from "@/components/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { coach } from "../coach";
import { useT } from "../i18n";
import { useStore } from "../store";

/** Model output is rendered as markdown; it is sanitized because it quotes the candidate and their screen. */
function Markdown({ text }: { text: string }) {
  const html = useMemo(() => DOMPurify.sanitize(marked.parse(text, { async: false })), [text]);
  return <div className="md report" dangerouslySetInnerHTML={{ __html: html }} />;
}

/**
 * Editing a report template. With a report on screen, the preview follows the draft as you type,
 * so the effect of every placeholder is visible.
 */
function TemplateEditor({ draft }: { draft: string }) {
  const report = useStore((s) => s.report);
  const set = useStore((s) => s.set);
  const [problem, setProblem] = useState<string | null>(null);
  const [newName, setNewName] = useState("");
  const t = useT();
  let preview = "";
  let previewError: string | null = null;
  if (report) {
    try {
      preview = coach.reportMarkdown(draft);
    } catch (e) {
      previewError = e instanceof Error ? e.message : String(e);
    }
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2.5">
      <p className="hint-text">{t("template.hint")}</p>
      <Textarea className="min-h-72 flex-1 resize-none bg-well font-mono text-xs" spellCheck={false} value={draft} onChange={(e) => set({ templateDraft: e.target.value })} />
      {(problem || previewError) && <pre className="guide-error">{problem ?? previewError}</pre>}
      <div className="toolbar flush">
        <Button size="sm" onClick={() => void coach.saveTemplate(draft).then(setProblem)}>
          {t("template.save")}
        </Button>
        <Input className="h-8 w-40 bg-well" value={newName} onChange={(e) => setNewName(e.target.value)} placeholder={t("template.newName")} />
        <Button size="sm" variant="secondary" disabled={!newName.trim()} onClick={() => void coach.saveTemplateAs(newName, draft).then(setProblem)}>
          {t("template.saveAs")}
        </Button>
        <span className="spacer" />
        <Button size="sm" variant="ghost" onClick={() => set({ templateDraft: DEFAULT_REPORT_TEMPLATE })}>
          {t("template.reset")}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => set({ templateDraft: null })}>
          {t("library.cancel")}
        </Button>
      </div>
      {preview && (
        <>
          <span className="label">{t("template.preview")}</span>
          <Markdown text={preview} />
        </>
      )}
    </div>
  );
}

/** The scorecard report: drafted from the whole interview through an editable template, reviewed and owned by the interviewer. */
export function ReportPanel() {
  const { started, listening, report, reporting, turns, forgotten, templateDraft, library, config, set } = useStore();
  const [copied, setCopied] = useState(false);
  const [confirmNew, setConfirmNew] = useState(false);
  const t = useT();
  let markdown = "";
  try {
    markdown = report ? coach.reportMarkdown() : "";
  } catch {
    markdown = "";
  }
  const templates = library.templates.map((x) => ({ value: x.name, label: x.name.replace(/\.md$/, "") }));

  return (
    <section className="panel">
      <div className="toolbar border-b">
        <Button size="sm" disabled={!started || reporting || forgotten || turns.length === 0} onClick={() => void coach.writeReport()}>
          <FileText />
          {t(reporting ? "report.writing" : report ? "report.rewrite" : "report.write")}
        </Button>
        {report && (
          <>
            <Button size="sm" variant="secondary" onClick={() => void coach.saveReport()} title={t(config.forgetAfterSave ? "report.saveForgetsTitle" : "report.saveTitle")}>
              <Download />
              {t("report.save")}
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => void navigator.clipboard.writeText(markdown).then(() => (setCopied(true), setTimeout(() => setCopied(false), 1500)))}
            >
              {copied ? <Check className="text-said" /> : <Copy />}
              {t("report.copy")}
            </Button>
          </>
        )}
        <span className="spacer" />
        {started && (
          <Button
            size="sm"
            variant="ghost"
            className={confirmNew ? "text-signal hover:text-signal" : ""}
            onClick={() => (confirmNew ? void coach.newInterview().then(() => setConfirmNew(false)) : setConfirmNew(true))}
          >
            <RotateCcw />
            {t(confirmNew ? "report.newConfirm" : "report.new")}
          </Button>
        )}
      </div>
      <div className="toolbar border-b">
        <span className="muted">{t("template.label")}</span>
        <div className="w-48 flex-none">
          <Choice value={config.reportTemplate} options={templates} onChange={(name) => void coach.updateConfig({ reportTemplate: name })} />
        </div>
        <Button size="sm" variant="ghost" onClick={() => set({ templateDraft: templateDraft === null ? coach.templateSource() : null })}>
          <PencilLine />
          {t("template.edit")}
        </Button>
      </div>
      <div className="scroll">
        {templateDraft !== null ? (
          <TemplateEditor draft={templateDraft} />
        ) : (
          <>
            {!started && !report && <p className="empty">{t("report.empty")}</p>}
            {started && listening && !report && <p className="muted">{t("report.whileListening")}</p>}
            {reporting && !report && <p className="muted">{t("report.writingHint")}</p>}
            {forgotten && <p className="muted">{t("report.forgotten")}</p>}
            {report && <Markdown text={markdown} />}
          </>
        )}
      </div>
    </section>
  );
}
