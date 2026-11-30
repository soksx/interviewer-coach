import { clock, judgePaste, type ScreenObservation } from "@coach/engine";
import DOMPurify from "dompurify";
import hljs from "highlight.js/lib/common";
import { Camera } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { coach } from "../coach";
import { useT, type MessageKey } from "../i18n";
import { useStore } from "../store";

/** The candidate's code as last read from their screen. Read-only: it is theirs. */
function Editor({ code, lang }: { code: string; lang: string }) {
  const html = useMemo(() => {
    const language = hljs.getLanguage(lang.toLowerCase()) ? lang.toLowerCase() : "plaintext";
    return hljs.highlight(code, { language }).value;
  }, [code, lang]);
  const lines = code.split("\n").length;
  return (
    <div className="editor">
      <div className="editor-head">
        <span>{lang || "code"}</span>
      </div>
      <div className="editor-body">
        <pre className="gutter" aria-hidden>
          {Array.from({ length: lines }, (_, i) => i + 1).join("\n")}
        </pre>
        <pre className="code">
          <code dangerouslySetInnerHTML={{ __html: html }} />
        </pre>
      </div>
    </div>
  );
}

let renderCount = 0;

/** Mermaid is large, so it loads on first use. */
async function renderMermaid(source: string): Promise<string> {
  const { default: mermaid } = await import("mermaid");
  // Plain SVG text labels (not embedded HTML) so the sanitized output keeps them.
  mermaid.initialize({ startOnLoad: false, theme: "dark", securityLevel: "strict", fontFamily: "inherit", htmlLabels: false, flowchart: { htmlLabels: false } });
  const { svg } = await mermaid.render(`board-${renderCount++}`, source);
  return svg;
}

/** The candidate's diagram, redrawn from the boxes and arrows read off their whiteboard. */
function toMermaid(diagram: ScreenObservation["diagram"]): string {
  const ids = new Map<string, string>();
  const id = (label: string) => {
    if (!ids.has(label)) ids.set(label, `n${ids.size}`);
    return ids.get(label)!;
  };
  const quote = (s: string) => `"${s.replaceAll('"', "'")}"`;
  const lines = ["flowchart LR"];
  for (const node of diagram.nodes) lines.push(`  ${id(node)}[${quote(node)}]`);
  for (const e of diagram.edges) {
    const arrow = e.label ? `-->|${quote(e.label)}|` : "-->";
    lines.push(`  ${id(e.from)}[${quote(e.from)}] ${arrow} ${id(e.to)}[${quote(e.to)}]`);
  }
  return lines.join("\n");
}

function Diagram({ diagram }: { diagram: ScreenObservation["diagram"] }) {
  const [svg, setSvg] = useState("");
  const latest = useRef(0);
  const source = diagram.nodes.length || diagram.edges.length ? toMermaid(diagram) : "";
  useEffect(() => {
    if (!source) return setSvg("");
    const ticket = ++latest.current;
    renderMermaid(source)
      .then((out) => ticket === latest.current && setSvg(DOMPurify.sanitize(out, { USE_PROFILES: { svg: true, svgFilters: true, html: true } })))
      .catch(() => {});
  }, [source]);
  return svg ? <div className="board" dangerouslySetInnerHTML={{ __html: svg }} /> : null;
}

const KIND: Record<ScreenObservation["kind"], MessageKey> = {
  none: "screen.kind.none",
  code: "screen.kind.code",
  diagram: "screen.kind.diagram",
  document: "screen.kind.document",
  browser: "screen.kind.browser",
  other: "screen.kind.other",
};

/** What the candidate is sharing: their code as it grows, their diagram, anything worth noticing. */
export function ScreenPanel() {
  const { screen, sharingNow, code, started, listening, config } = useStore();
  const t = useT();
  const o = screen?.observation;
  const history = code.filter((c) => c.title === o?.title);
  const latest = history.at(-1);

  return (
    <section className="panel">
      <div className="toolbar border-b">
        {o ? (
          <>
            <span className="kind">{t(KIND[o.kind])}</span>
            <strong className="min-w-0 truncate">{o.title}</strong>
            <span className="muted">{t(sharingNow ? "screen.sharing" : "screen.lastSeen", { at: clock(screen.at) })}</span>
          </>
        ) : (
          <span className="muted">{t(listening && config.watchScreen ? "screen.waiting" : "screen.off")}</span>
        )}
        <span className="spacer" />
        <Button size="sm" variant="secondary" disabled={!started} onClick={() => void coach.snapshot()}>
          <Camera />
          {t("screen.readNow")}
        </Button>
      </div>
      <div className="scroll">
        {!o && <p className="empty">{t("screen.empty")}</p>}
        {o?.activity && <p>{o.activity}</p>}
        {o && o.integrity.length > 0 && (
          <ul className="signals">
            {o.integrity.map((item, i) => (
              <li key={i} className="signal strong">
                {item}
              </li>
            ))}
          </ul>
        )}
        {o?.kind === "code" && latest && <Editor code={latest.text} lang={latest.language} />}
        {o?.kind === "diagram" && <Diagram diagram={o.diagram} />}
        {history.length > 1 && (
          <section className="ctx-block">
            <span className="label">{t("screen.growth")}</span>
            <ul className="growth">
              {history.map((s, i) => {
                const burst = judgePaste(s).burst;
                return (
                  <li key={i} className={cn(burst && "burst")}>
                    <span className="tabular-nums">{clock(s.at)}</span>
                    <span className="text-said tabular-nums">+{s.added}</span>
                    <span className="text-fog tabular-nums">−{s.removed}</span>
                    <span className="muted">{t("screen.lines", { count: String(s.lines) })}</span>
                    {burst && <span className="text-signal">{t("screen.burst")}</span>}
                  </li>
                );
              })}
            </ul>
          </section>
        )}
      </div>
    </section>
  );
}
