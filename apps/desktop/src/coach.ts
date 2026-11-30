import {
  createLlm,
  CUSTOM_PROVIDER,
  DEFAULT_STT,
  describeLlmError,
  DEFAULT_REPORT_TEMPLATE,
  extractBrief,
  GuideError,
  guideInfo,
  InterviewSession,
  MockLLM,
  parseGuide,
  parseReportTemplate,
  renderReport,
  type Role,
  STT_PROVIDERS,
  sttLanguage,
  tierReady,
  type CoachEvent,
  type Guide,
  type ImageInput,
  type LLM,
  type SttStream,
  type TierSettings,
} from "@coach/engine";
import { t, UI_LANGUAGES, uiLanguageCode } from "./i18n";
import { watchLayout } from "./layout";
import { watchMeetings } from "./meeting";
import { platform } from "./platform";
import { watchScreen } from "./screenWatch";
import { native, type AudioSource, type LibraryKind } from "./native";
import baseTechnicalGuide from "../../../guides/base-technical.md?raw";
import backendSeniorGuide from "../../../guides/backend-senior.md?raw";
import { DEFAULT_CONFIG, INTERVIEW_RESET, useStore, type Config } from "./store";

const { getState: get, setState: set } = useStore;

let llm: LLM = new MockLLM();
let session: InterviewSession | null = null;
const streams = new Map<AudioSource, SttStream>();
let ticker: ReturnType<typeof setInterval> | undefined;
/** The user chose to run this interview without a guide. Asked again for the next one. */
let guideWaived = false;

/** Guides in the library by id, so `extends` can be resolved while a guide is edited. */
const guideSources = new Map<string, string>();
/** Report templates in the library by file name. */
const templateSources = new Map<string, string>();

/** What a new library starts with. */
const SEED: Record<LibraryKind, Record<string, string>> = {
  guides: { "base-technical.md": baseTechnicalGuide, "backend-senior.md": backendSeniorGuide },
  "report-templates": { "default.md": DEFAULT_REPORT_TEMPLATE },
};

/** Used when there is no guide: a minimal one, so the timeline, insights and report still work. */
const FREEFORM_GUIDE = `---
id: freeform
title: Technical interview
competencies:
  - { id: technical, name: Technical depth }
  - { id: problem-solving, name: Problem solving }
  - { id: communication, name: Explaining their work }
sections:
  - { id: interview, title: Interview, minutes: 60 }
---
No guide was prepared. Judge only what the candidate says and shows.`;

function onEvent(e: CoachEvent): void {
  switch (e.type) {
    case "transcript":
      if (!e.final) set((s) => ({ captions: { ...s.captions, [e.who]: e.text } }));
      break;
    case "turn":
      set((s) => ({ turns: [...s.turns, e.turn], captions: { ...s.captions, [e.turn.who]: "" } }));
      break;
    case "turns":
      set({ turns: e.turns });
      break;
    case "participant":
      set((s) => ({
        participants: e.isNew ? [...s.participants, e.participant] : s.participants.map((p) => (p.id === e.participant.id ? e.participant : p)),
      }));
      break;
    case "plan":
      set({ plan: e.plan });
      break;
    case "insight":
      set((s) => {
        // A SKIP means the answer did not need a comment: drop the card.
        if (e.insight.skip) return { insights: s.insights.filter((i) => i.id !== e.id) };
        const existing = s.insights.find((i) => i.id === e.id);
        if (existing) return { insights: s.insights.map((i) => (i.id === e.id ? { ...i, insight: e.insight, done: e.done, timing: e.timing } : i)) };
        return { insights: [{ id: e.id, at: session?.now() ?? 0, insight: e.insight, done: e.done, timing: e.timing }, ...s.insights].slice(0, 40) };
      });
      break;
    case "screen": {
      set({ sharingNow: e.observation.shared });
      if (!e.observation.shared) break;
      set({ screen: { observation: e.observation, at: e.at } });
      const workspace = e.observation.kind === "code" || e.observation.kind === "diagram";
      if (e.isNew && workspace && get().config.autoSwitchView && get().tab === "live") set({ tab: "screen", collapsed: false });
      break;
    }
    case "code":
      set((s) => ({ code: [...s.code, e.snapshot].slice(-60) }));
      break;
    case "signal":
      set((s) => ({ signals: [...s.signals, e.signal] }));
      break;
    case "error":
      set({ error: e.message });
      break;
  }
}

/** Provider, model and credentials for one tier, as the engine wants them. */
export function tierSettings(config: Config, tier: "fast" | "smart"): TierSettings {
  const provider = config[`${tier}Provider`];
  return {
    provider,
    model: config[`${tier}Model`],
    apiKey: config.keys[provider] ?? "",
    baseUrl: provider === CUSTOM_PROVIDER ? config.customUrl : undefined,
  };
}

function rebuildLlm(config: Config): void {
  const fast = tierSettings(config, "fast");
  const smart = tierSettings(config, "smart");
  // Both tiers need a usable provider; until then the app runs on canned output.
  const demo = !(tierReady(fast) && tierReady(smart));
  llm = demo ? new MockLLM() : createLlm({ fast, smart, smartEffort: config.smartEffort, browser: true });
  document.documentElement.lang = uiLanguageCode(config.uiLanguage);
  set({ demo });
}

/** The interview language: the setting, unless it defers to the guide. */
function interviewLanguage(config: Config, guide: Guide): string {
  return config.language === "guide" ? guide.language : config.language;
}

/** A fresh session for a new interview, on the current guide. */
function newSession(): InterviewSession {
  session?.stop();
  const { config, guide, brief } = get();
  const uiCode = uiLanguageCode(config.uiLanguage);
  session = new InterviewSession(llm, onEvent, guide ?? parseGuide(FREEFORM_GUIDE), {
    // You are named after the setting.
    participants: config.interviewerName ? [{ source: "mic", voice: 0, name: config.interviewerName, role: "interviewer" }] : undefined,
    language: interviewLanguage(config, guide ?? parseGuide(FREEFORM_GUIDE)),
    notesLanguage: UI_LANGUAGES.find((l) => l.code === uiCode)?.english ?? "English",
  });
  session.brief = brief;
  return session;
}

/** Applies the platform look, and the system blur where the setting allows it. */
async function applyGlass(mode: Config["glass"]): Promise<void> {
  const root = document.documentElement;
  root.classList.add(`platform-${platform.id}`);
  const wanted = mode === "on" || (mode === "auto" && platform.glassByDefault);
  const glass = await native.setNativeGlass(wanted, platform.shellRadius).catch(() => "none" as const);
  root.classList.toggle("native-blur", glass !== "none");
  root.classList.toggle("liquid-glass", glass === "liquid");
}

async function applyStreamSafe(enabled: boolean): Promise<void> {
  try {
    const hidden = await native.setStreamSafe(enabled);
    set({ captureHidingBlocked: enabled && !hidden });
  } catch (e) {
    set({ error: String(e) });
  }
}

function loadGuide(source: string): Guide | null {
  if (!source.trim()) {
    set({ guide: null, guideError: null });
    return null;
  }
  try {
    const guide = parseGuide(source, (id) => guideSources.get(id));
    set({ guide, guideError: null });
    return guide;
  } catch (e) {
    set({ guide: null, guideError: e instanceof GuideError ? e.issues.join("\n") : String(e) });
    return null;
  }
}

/**
 * The call's audio is the candidate (and anyone else on the call, told apart by voice); your
 * microphone is you.
 */
async function openSource(source: AudioSource, s: InterviewSession): Promise<void> {
  const { config, brief, guide } = get();
  const provider = STT_PROVIDERS[config.sttProvider] ?? STT_PROVIDERS[DEFAULT_STT]!;
  const from = source === "system" ? "call" : "mic";
  const language = guide ? interviewLanguage(config, guide) : config.language === "guide" ? "auto" : config.language;
  const stt = provider.open(
    {
      apiKey: config.deepgramKey,
      baseUrl: config.sttUrl,
      sampleRate: 16000,
      language: sttLanguage(language),
      keyterms: brief?.keyterms,
      diarize: from === "call" && config.diarize,
    },
    {
      onPartial: (text, voice) => s.heardPartial(from, text, voice),
      onFinal: (text, endOfTurn, voice) => s.heardFinal(from, text, endOfTurn, voice),
      onError: (message) => set({ error: message }),
    },
  );
  streams.set(source, stt);
  await native.startAudio(source, (chunk) => stt.send(chunk));
}

async function stopAudio(): Promise<void> {
  for (const [source, stt] of streams) {
    stt.close();
    await native.stopAudio(source).catch(() => {});
  }
  streams.clear();
  clearInterval(ticker);
}

/** The selected report template's source (the built-in one if it is missing or broken). */
function templateSource(): string {
  const source = templateSources.get(get().config.reportTemplate);
  if (!source) return DEFAULT_REPORT_TEMPLATE;
  try {
    parseReportTemplate(source);
    return source;
  } catch {
    return DEFAULT_REPORT_TEMPLATE;
  }
}

export const coach = {
  async init(): Promise<void> {
    const saved = (await native.loadConfig().catch(() => ({}))) as Partial<Config>;
    const config: Config = { ...DEFAULT_CONFIG, ...saved, keys: { ...saved.keys } };
    set({ config });
    rebuildLlm(config);
    await coach.refreshLibrary();
    loadGuide(get().guideSource);
    await applyStreamSafe(config.streamSafe);
    await applyGlass(config.glass);
    set({
      ready: true,
      meetingApps: await native.detectMeetingApps().catch(() => []),
      displays: await native.listDisplays().catch(() => []),
    });
    watchLayout();
    watchMeetings();
    watchScreen();
  },

  async updateConfig(patch: Partial<Config>): Promise<void> {
    const config = { ...get().config, ...patch };
    set({ config });
    await native.saveConfig(config).catch((e) => set({ error: String(e) }));
    if ("streamSafe" in patch) await applyStreamSafe(config.streamSafe);
    if ("glass" in patch) await applyGlass(config.glass);
    const affectsLlm = ["keys", "fastProvider", "smartProvider", "customUrl", "fastModel", "smartModel", "smartEffort", "uiLanguage"].some((k) => k in patch);
    if (affectsLlm) rebuildLlm(config);
    if ("libraryRoot" in patch) {
      await coach.refreshLibrary();
      loadGuide(get().guideSource);
    }
  },

  async toggleCollapsed(): Promise<void> {
    set({ collapsed: !get().collapsed });
  },

  /** Starts or pauses listening. The first start begins the interview clock. */
  async toggleListening(): Promise<void> {
    if (get().listening) {
      await stopAudio();
      guideWaived = false;
      set({ listening: false, captions: {} });
      return;
    }
    if (!get().guide && !guideWaived && !get().started) {
      set({ guideGate: true, collapsed: false });
      return;
    }
    if (!get().config.deepgramKey) {
      set({ error: t("error.needDeepgram"), tab: "settings", collapsed: false });
      return;
    }
    const s = get().started && session ? session : newSession();
    try {
      // The candidate's side (the call's audio) is required; without your microphone the plan
      // cannot see which questions you asked, but everything else works.
      const [, mic] = await Promise.all([openSource("system", s), openSource("mic", s).catch((e: unknown) => e)]);
      if (mic !== undefined) {
        streams.get("mic")?.close();
        streams.delete("mic");
      }
      s.start();
      clearInterval(ticker);
      ticker = setInterval(() => s.tick(), 5000);
      set({ listening: true, started: true, error: mic === undefined ? null : t("error.noMic", { reason: String(mic) }) });
    } catch (e) {
      await stopAudio();
      set({ error: t("error.audioFailed", { reason: e instanceof Error ? e.message : String(e) }) });
    }
  },

  /** Clears the interview so the next Listen starts a new one. Preparation is kept. */
  async newInterview(): Promise<void> {
    if (get().listening) await coach.toggleListening();
    session?.stop();
    session = null;
    set({ ...INTERVIEW_RESET, tab: "live" });
  },

  async startWithoutGuide(): Promise<void> {
    guideWaived = true;
    set({ guideGate: false });
    await coach.toggleListening();
    if (get().listening) set({ tab: "live", collapsed: false });
  },

  prepareFirst(): void {
    set({ guideGate: false, tab: "prepare", collapsed: false });
  },

  /** Called by the screen watcher with a capture of the call window that changed. */
  async observeScreen(image: ImageInput): Promise<void> {
    await session?.observeScreen(image);
  },

  /** Reads the shared screen now (shortcut), whatever the change detection thinks. */
  async snapshot(): Promise<void> {
    if (!session) return;
    try {
      const image = await captureShared();
      session.note("(marked moment)");
      await session.observeScreen(image);
      set({ notes: [...session.notes] });
    } catch (e) {
      set({ error: e instanceof Error ? e.message : String(e) });
    }
  },

  /** Asks for an insight on the candidate's last answer now. */
  comment(): void {
    void session?.comment();
  },

  note(text: string): void {
    if (!session) return;
    session.note(text);
    set({ notes: [...session.notes] });
  },

  /** Names a voice or changes its role; earlier turns follow. */
  setParticipant(id: string, patch: { name?: string; role?: Role }): void {
    session?.setParticipant(id, patch);
  },

  /** One person had two voice numbers on the call: fold `from` into `into`. */
  mergeParticipant(from: string, into: string): void {
    session?.mergeParticipant(from, into);
  },

  moveTo(sectionId: string): void {
    session?.moveTo(sectionId);
  },

  markAsked(questionId: string): void {
    session?.markAsked(questionId);
  },

  // ---- preparation ----

  setGuideSource(source: string, name = get().guideName, dirty = true): void {
    localStorage.setItem("coach.guide", source);
    localStorage.setItem("coach.guideName", name);
    set({ guideSource: source, guideName: name, guideDirty: dirty });
    loadGuide(source);
  },

  /** Imports a guide file from anywhere; it can then be saved into the library. */
  async openGuide(): Promise<void> {
    try {
      const file = await native.openText(t("dialog.pickGuide"), ["md", "markdown", "yaml", "yml"]);
      if (file) coach.setGuideSource(file.text, "", true);
    } catch (e) {
      set({ error: e instanceof Error ? e.message : String(e) });
    }
  },

  // ---- library ----

  /**
   * Reads the library's guides and report templates. A library with no files of a kind gets the
   * bundled examples, so there is always something to start from.
   */
  async refreshLibrary(): Promise<void> {
    const root = get().config.libraryRoot;
    try {
      for (const kind of ["guides", "report-templates"] as const) {
        if ((await native.libraryList(root, kind)).length) continue;
        for (const [name, contents] of Object.entries(SEED[kind])) await native.libraryWrite(root, kind, name, contents);
      }
      const [guides, templates, path] = await Promise.all([
        native.libraryList(root, "guides"),
        native.libraryList(root, "report-templates"),
        native.libraryPath(root, "guides"),
      ]);
      guideSources.clear();
      for (const g of guides) {
        const source = await native.libraryRead(root, "guides", g.name);
        const id = guideInfo(source)?.id;
        if (id) guideSources.set(id, source);
      }
      templateSources.clear();
      for (const tpl of templates) templateSources.set(tpl.name, await native.libraryRead(root, "report-templates", tpl.name));
      set({ library: { guides, templates, path: path.replace(/[\\/]guides$/, "") } });
    } catch (e) {
      set({ error: t("error.library", { reason: e instanceof Error ? e.message : String(e) }) });
    }
  },

  async loadGuideFromLibrary(name: string): Promise<void> {
    const source = await native.libraryRead(get().config.libraryRoot, "guides", name).catch((e: unknown) => {
      set({ error: String(e) });
      return null;
    });
    if (source !== null) coach.setGuideSource(source, name, false);
  },

  /**
   * Saves the guide into the library. `asId` saves a copy under a new id (and file name), the way
   * to start a new guide from an existing one.
   */
  async saveGuide(asId?: string): Promise<void> {
    let source = get().guideSource;
    const info = guideInfo(source);
    if (!info?.id) return set({ error: t("error.guideNeedsId") });
    let id = info.id;
    if (asId) {
      id = asId.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");
      if (!id) return;
      source = source.replace(/^(\uFEFF?(?:---[ \t]*\r?\n)?(?:[\s\S]*?\n)?)id:[^\n]*/, `$1id: ${id}`);
    }
    const name = `${id}.md`;
    try {
      await native.libraryWrite(get().config.libraryRoot, "guides", name, source);
      coach.setGuideSource(source, name, false);
      await coach.refreshLibrary();
      loadGuide(source);
    } catch (e) {
      set({ error: String(e) });
    }
  },

  async deleteGuide(name: string): Promise<void> {
    await native.libraryDelete(get().config.libraryRoot, "guides", name).catch((e: unknown) => set({ error: String(e) }));
    if (get().guideName === name) set({ guideName: "", guideDirty: true });
    await coach.refreshLibrary();
  },

  setCandidate(patch: { candidateName?: string; cv?: string; jobOffer?: string }): void {
    set(patch);
    if (patch.candidateName !== undefined) localStorage.setItem("coach.candidate", patch.candidateName);
    if (patch.cv !== undefined) localStorage.setItem("coach.cv", patch.cv);
    if (patch.jobOffer !== undefined) localStorage.setItem("coach.jobOffer", patch.jobOffer);
  },

  async openCv(): Promise<void> {
    try {
      const file = await native.openText(t("dialog.pickCv"), ["md", "txt"]);
      if (file) coach.setCandidate({ cv: file.text });
    } catch (e) {
      set({ error: e instanceof Error ? e.message : String(e) });
    }
  },

  /** Reads the CV against the guide: claims to verify, gaps, terms for speech recognition. */
  async prepareBrief(): Promise<void> {
    const { guide, cv, jobOffer } = get();
    set({ preparing: true, error: null });
    try {
      const brief = await extractBrief(llm, guide ?? parseGuide(FREEFORM_GUIDE), cv, jobOffer);
      localStorage.setItem("coach.brief", JSON.stringify(brief));
      if (session) session.brief = brief;
      set({ brief });
    } catch (e) {
      set({ error: describeLlmError(e) });
    } finally {
      set({ preparing: false });
    }
  },

  clearBrief(): void {
    localStorage.removeItem("coach.brief");
    if (session) session.brief = null;
    set({ brief: null });
  },

  // ---- report ----

  templateSource,

  /** Saves the template being edited; returns the problem if it does not parse. */
  async saveTemplate(source: string): Promise<string | null> {
    try {
      parseReportTemplate(source);
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
    const name = get().config.reportTemplate || "default.md";
    try {
      await native.libraryWrite(get().config.libraryRoot, "report-templates", name, source);
      templateSources.set(name, source);
      set({ templateDraft: null });
      await coach.refreshLibrary();
      return null;
    } catch (e) {
      return String(e);
    }
  },

  /** Saves the template being edited as a new file and selects it. */
  async saveTemplateAs(name: string, source: string): Promise<string | null> {
    const file = `${name.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "") || "template"}.md`;
    await coach.updateConfig({ reportTemplate: file });
    return coach.saveTemplate(source);
  },

  async writeReport(): Promise<void> {
    if (!session || get().forgotten) return;
    set({ reporting: true, error: null, tab: "report", collapsed: false });
    try {
      set({ report: await session.report(templateSource()), reportDurationMs: session.now() });
    } catch (e) {
      set({ error: describeLlmError(e) });
    } finally {
      set({ reporting: false });
    }
  },

  /** The report through the selected template. Throws TemplateError for a broken template. */
  reportMarkdown(template: string = templateSource()): string {
    const { report, candidateName, config, reportDurationMs } = get();
    if (!report || !session) return "";
    return renderReport(
      report,
      session.guide,
      {
        candidate: candidateName || get().brief?.name || t("report.candidate"),
        interviewer: config.interviewerName || undefined,
        date: new Date().toISOString().slice(0, 10),
        durationMs: reportDurationMs,
      },
      template,
    );
  },

  /**
   * Saves the report as Markdown. With "forget after saving" on (the default), the transcript,
   * screen reads and notes are then dropped from memory: the report is all the interview leaves.
   */
  async saveReport(): Promise<void> {
    const md = coach.reportMarkdown();
    if (!md) return;
    const name = `${(get().candidateName || "candidate").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-")}-${session?.guide.id ?? "interview"}.md`;
    try {
      const saved = await native.saveText(name, md);
      if (saved && get().config.forgetAfterSave) coach.forget();
    } catch (e) {
      set({ error: String(e) });
    }
  },

  /** Drops the transcript, screen reads and notes; keeps the report on screen. */
  forget(): void {
    if (get().listening) void coach.toggleListening();
    session?.forget();
    set({ turns: [], captions: {}, insights: [], screen: null, code: [], notes: [], forgotten: true });
  },
};

/** A capture of the candidate's shared screen, from the configured source. */
export async function captureShared(): Promise<ImageInput & { thumb: number[] }> {
  const { config, displays, meeting } = get();
  if (config.captureSource === "meeting") return native.captureMeeting(meeting?.id);
  const display = displays.some((d) => d.id === config.captureSource) ? config.captureSource : undefined;
  return native.captureScreen(display);
}
