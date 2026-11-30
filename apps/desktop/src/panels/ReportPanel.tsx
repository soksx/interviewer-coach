import DOMPurify from "dompurify";
import { marked } from "marked";
import { Check, Copy, Download, FileText, RotateCcw } from "lucide-react";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { coach } from "../coach";
import { useT } from "../i18n";
import { useStore } from "../store";

/** Model output is rendered as markdown; it is sanitized because it quotes the candidate and their screen. */
function Markdown({ text }: { text: string }) {
  const html = useMemo(() => DOMPurify.sanitize(marked.parse(text, { async: false })), [text]);
  return <div className="md report" dangerouslySetInnerHTML={{ __html: html }} />;
}

/** The scorecard report: drafted from the whole interview, reviewed and owned by the interviewer. */
export function ReportPanel() {
  const { started, listening, report, reporting, turns } = useStore();
  const [copied, setCopied] = useState(false);
  const [confirmNew, setConfirmNew] = useState(false);
  const t = useT();
  const markdown = report ? coach.reportMarkdown() : "";

  return (
    <section className="panel">
      <div className="toolbar border-b">
        <Button size="sm" disabled={!started || reporting || turns.length === 0} onClick={() => void coach.writeReport()}>
          <FileText />
          {t(reporting ? "report.writing" : report ? "report.rewrite" : "report.write")}
        </Button>
        {report && (
          <>
            <Button size="sm" variant="secondary" onClick={() => void coach.saveReport()}>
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
      <div className="scroll">
        {!started && <p className="empty">{t("report.empty")}</p>}
        {started && listening && !report && <p className="muted">{t("report.whileListening")}</p>}
        {reporting && !report && <p className="muted">{t("report.writingHint")}</p>}
        {report && <Markdown text={markdown} />}
      </div>
    </section>
  );
}
