import { ChevronDown, ChevronUp, Eye, EyeOff, Power, Settings, ShieldAlert, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { coach } from "./coach";
import { useT, type MessageKey } from "./i18n";
import { isTauri, native } from "./native";
import { shortcutLabel } from "./platform";
import { WORKSPACE_TABS } from "./layoutPlan";
import { LivePanel } from "./panels/LivePanel";
import { PlanPanel } from "./panels/PlanPanel";
import { PreparePanel } from "./panels/PreparePanel";
import { ReportPanel } from "./panels/ReportPanel";
import { ScreenPanel } from "./panels/ScreenPanel";
import { SettingsPanel } from "./panels/SettingsPanel";
import { useStore, type Tab } from "./store";

const TABS: { id: Tab; label: MessageKey }[] = [
  { id: "live", label: "tab.live" },
  { id: "plan", label: "tab.plan" },
  { id: "screen", label: "tab.screen" },
  { id: "report", label: "tab.report" },
  { id: "prepare", label: "tab.prepare" },
];

/** What the collapsed bar says: the most useful thing for the moment the interviewer is in. */
function Status() {
  const { listening, started, meeting, guide, candidateName, demo, insights, plan, guideGate, set } = useStore();
  const t = useT();
  const open = (tab: Tab) => set({ tab, collapsed: false });
  const row = "flex min-w-0 flex-1 items-center gap-2";
  const quiet = "h-7 min-w-0 flex-1 justify-start rounded-md px-2 font-normal";

  if (guideGate) {
    return (
      <div className={row}>
        <span className="status-text text-cue">{t("gate.bar")}</span>
        <Button size="sm" className="h-7" onClick={() => coach.prepareFirst()}>
          {t("gate.prepare")}
        </Button>
        <Button size="sm" variant="secondary" className="h-7" onClick={() => void coach.startWithoutGuide()}>
          {t("gate.startAnyway")}
        </Button>
      </div>
    );
  }
  if (meeting && !listening && !started) {
    return (
      <div className={row}>
        <span className="status-text">{t("bar.meeting", { app: meeting.label })}</span>
        <Button size="sm" className="h-7" onClick={() => void coach.toggleListening().then(() => useStore.getState().listening && open("live"))}>
          {t("bar.start")}
        </Button>
      </div>
    );
  }
  if (listening) {
    // The next question is what the interviewer glances at.
    const ask = insights[0]?.insight.ask || plan?.next?.ask;
    return (
      <Button variant="ghost" className={quiet} onClick={() => open("live")}>
        <span className="status-text text-left">
          {ask ? (
            <>
              <b className="text-cue">{t("live.askShort")}</b> {ask}
            </>
          ) : (
            "…"
          )}
        </span>
      </Button>
    );
  }
  if (started) {
    return (
      <div className={row}>
        <span className="status-text">{t("bar.paused")}</span>
        <Button size="sm" className="h-7" onClick={() => void coach.writeReport()}>
          {t("report.write")}
        </Button>
      </div>
    );
  }
  if (!guide) {
    return (
      <div className={row}>
        <Button size="sm" className="h-7" onClick={() => open("prepare")}>
          {t("bar.prepare")}
        </Button>
        {demo && <span className="status-text">{t("bar.demo")}</span>}
      </div>
    );
  }
  return (
    <Button variant="ghost" className={quiet} onClick={() => open("prepare")}>
      <span className="status-text text-left">{t("bar.readyFor", { title: candidateName ? `${guide.title} · ${candidateName}` : guide.title })}</span>
    </Button>
  );
}

/** Integrity signals that deserve attention, as a small counter in the bar. */
function SignalsBadge() {
  const signals = useStore((s) => s.signals);
  const set = useStore((s) => s.set);
  const t = useT();
  const serious = signals.filter((s) => s.severity !== "info");
  if (!serious.length) return null;
  const strong = serious.some((s) => s.severity === "strong");
  return (
    <BarIcon
      label={t("bar.signalsTitle", { count: String(serious.length) })}
      className={cn("w-auto gap-1 px-2", strong ? "text-signal hover:text-signal" : "text-cue hover:text-cue")}
      onClick={() => set({ tab: "live", collapsed: false })}
    >
      <ShieldAlert />
      <span className="text-xs font-semibold tabular-nums">{serious.length}</span>
    </BarIcon>
  );
}

/** Round, quiet buttons at the end of the bar. Tooltips are the system's, which can leave the window. */
function BarIcon({ label, className, ...props }: { label: string } & React.ComponentProps<typeof Button>) {
  return <Button variant="ghost" size="icon-sm" title={label} aria-label={label} className={cn("size-7.5 rounded-full text-fog", className)} {...props} />;
}

/** Quitting takes two clicks, so a stray one in the middle of an interview does nothing. */
function QuitButton() {
  const [armed, setArmed] = useState(false);
  const t = useT();
  useEffect(() => {
    if (!armed) return;
    const timer = setTimeout(() => setArmed(false), 3000);
    return () => clearTimeout(timer);
  }, [armed]);
  return (
    <BarIcon
      label={t(armed ? "bar.quitConfirm" : "bar.quit")}
      className={armed ? "bg-signal/20 text-signal hover:bg-signal/30 hover:text-signal" : "hover:text-signal"}
      onClick={() => (armed ? void native.quit() : setArmed(true))}
    >
      <Power />
    </BarIcon>
  );
}

function TopBar() {
  const { tab, collapsed, listening, started, config, captureHidingBlocked, set } = useStore();
  const t = useT();
  const hidden = config.streamSafe && !captureHidingBlocked;
  const hiddenTitle = captureHidingBlocked ? "bar.debugVisibleTitle" : hidden ? "bar.hiddenTitle" : "bar.visibleTitle";
  return (
    <header className="bar" data-tauri-drag-region>
      <button
        className={cn(
          "flex h-7.5 flex-none items-center gap-2 rounded-full pr-3.5 pl-3 text-[13px] font-semibold transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
          listening ? "bg-signal/15 text-[#ffd0cb] hover:bg-signal/25" : "bg-secondary hover:bg-accent",
        )}
        onClick={() => void coach.toggleListening()}
        title={t(listening ? "bar.stopTitle" : "bar.listenTitle")}
      >
        <span className={cn("size-2 rounded-full", listening ? "animate-pulse bg-signal" : "bg-fog")} />
        {t(listening ? "bar.listening" : started ? "bar.resume" : "bar.listen")}
      </button>

      {collapsed ? (
        <Status />
      ) : (
        <nav className="mx-auto flex gap-0.5 rounded-[calc(var(--radius-control)+3px)] bg-well p-[3px]" data-tauri-drag-region>
          {TABS.map((item) => (
            <button
              key={item.id}
              aria-current={tab === item.id ? "page" : undefined}
              className={cn(
                "h-6.5 rounded-(--radius-control) px-3 text-[13px] transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
                tab === item.id ? "bg-accent text-foreground shadow-xs" : "text-fog hover:text-foreground",
              )}
              onClick={() => set({ tab: item.id })}
            >
              {t(item.label)}
            </button>
          ))}
        </nav>
      )}

      <div className={cn("flex flex-none items-center gap-0.5", collapsed && "ml-auto")}>
        <SignalsBadge />
        <BarIcon
          label={t(hiddenTitle)}
          className={hidden ? "text-said hover:text-said" : "text-cue hover:text-cue"}
          onClick={() => void coach.updateConfig({ streamSafe: !config.streamSafe })}
        >
          {hidden ? <EyeOff /> : <Eye />}
        </BarIcon>
        <BarIcon
          label={t("bar.settingsTitle")}
          className={!collapsed && tab === "settings" ? "bg-accent text-foreground" : ""}
          onClick={() => set({ tab: "settings", collapsed: false })}
        >
          <Settings />
        </BarIcon>
        <BarIcon label={t("bar.collapseTitle", { keys: shortcutLabel("collapse", t) })} onClick={() => void coach.toggleCollapsed()}>
          {collapsed ? <ChevronDown /> : <ChevronUp />}
        </BarIcon>
        <QuitButton />
      </div>
    </header>
  );
}

export default function App() {
  const { tab, collapsed, error, config, guideGate, set } = useStore();
  const docked = !collapsed && WORKSPACE_TABS.includes(tab) && config.workspaceDock !== "center";
  const t = useT();

  useEffect(() => {
    void coach.init().then(async () => {
      // Browser preview only: ?ui=, ?tab= and ?gate= drive the interface, for demos and render checks.
      if (isTauri) return;
      const q = new URLSearchParams(location.search);
      if (q.has("ui")) await coach.updateConfig({ uiLanguage: q.get("ui")! });
      if (q.has("blur")) {
        // Stand-in for the system blur: a busy "desktop" behind the panel, blurred by CSS.
        document.documentElement.classList.add("native-blur", "preview-blur");
        if (q.get("blur") === "liquid") document.documentElement.classList.add("liquid-glass");
        document.body.style.background = "linear-gradient(120deg, #f6d365 0%, #fda085 30%, #7fd3ff 60%, #3a5bd9 100%)";
      }
      if (q.has("gate")) void coach.toggleListening();
      if (q.has("tab")) set({ tab: q.get("tab") as Tab, collapsed: false });
    });
    return native.onHotkey((name) => void (name === "collapse" ? coach.toggleCollapsed() : coach.snapshot()));
  }, [set]);

  // Set on the root element: the tint is derived there (and adjusted per platform look), so a
  // value set further down the tree would never reach it.
  useEffect(() => {
    document.documentElement.style.setProperty("--panel-alpha", String(config.opacity));
  }, [config.opacity]);

  return (
    <div className={`shell ${docked ? "docked" : "hanging"}`}>
      <TopBar />
      {!collapsed && (
        <main className="body">
          {error && (
            <div className="mx-4 mt-2.5 flex flex-none items-center gap-2 rounded-(--radius-block) bg-signal/15 py-1.5 pr-1.5 pl-3 text-[#ffd0cb]" role="alert">
              <span className="flex-1">{error}</span>
              <Button variant="ghost" size="icon-xs" className="rounded-full" onClick={() => set({ error: null })} aria-label={t("common.dismiss")}>
                <X />
              </Button>
            </div>
          )}
          {guideGate && (
            <div className="mx-4 mt-3 flex flex-none flex-col gap-2.5 rounded-(--radius-block) bg-cue/12 px-3.5 py-3" role="alertdialog" aria-label={t("gate.short")}>
              <p>
                <strong className="text-cue">{t("gate.short")}</strong> {t("gate.body")}
              </p>
              <div className="flex gap-2">
                <Button size="sm" onClick={() => coach.prepareFirst()}>
                  {t("gate.prepare")}
                </Button>
                <Button size="sm" variant="secondary" onClick={() => void coach.startWithoutGuide()}>
                  {t("gate.startAnyway")}
                </Button>
              </div>
            </div>
          )}
          {tab === "live" && <LivePanel />}
          {tab === "plan" && <PlanPanel />}
          {tab === "screen" && <ScreenPanel />}
          {tab === "report" && <ReportPanel />}
          {tab === "prepare" && <PreparePanel />}
          {tab === "settings" && <SettingsPanel />}
        </main>
      )}
    </div>
  );
}
