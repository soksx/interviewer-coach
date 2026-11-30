import type { CandidateBrief, CodeSnapshot, Effort, Guide, Insight, IntegritySignal, Participant, PlanState, Report, ScreenObservation, Timing, Turn } from "@coach/engine";
import { create } from "zustand";
import type { DisplayInfo, LibraryEntry, MeetingTarget } from "./native";

/**
 * Live: what the candidate just showed and what to ask next. Plan: the guide and where the
 * interview is in it. Screen: what the candidate is sharing. Report: the scorecard at the end.
 */
export type Tab = "live" | "plan" | "screen" | "report" | "prepare" | "settings";

export interface Config {
  /** API keys by model provider id (see the engine's provider registry). */
  keys: Record<string, string>;
  /** Provider for live insights and screen reading, and for the brief and the report. They can differ. */
  fastProvider: string;
  smartProvider: string;
  /** Address of your own OpenAI-compatible server, used by the "custom" provider. */
  customUrl: string;
  deepgramKey: string;
  /** Address of a self-hosted Deepgram server; empty for Deepgram's cloud. */
  sttUrl: string;
  /** App language for menus, labels, insights and the report: a UI language code, or "system". */
  uiLanguage: string;
  /** Interview language: "guide" to use the guide's, a language pack code, or "auto". */
  language: string;
  /** Id of a provider in the engine speech-to-text registry. */
  sttProvider: string;
  fastModel: string;
  smartModel: string;
  smartEffort: Effort;
  streamSafe: boolean;
  /** What to do when a meeting app starts using the microphone. */
  onMeeting: "listen" | "prompt" | "off";
  /** While listening, read the candidate's shared screen when it changes. */
  watchScreen: boolean;
  /** Where the shared screen is read from: the call window, the display under the pointer, or a display id. */
  captureSource: string;
  /** Open the Screen view when the candidate starts sharing code or a diagram. */
  autoSwitchView: boolean;
  /** Display for the bar: a display id, or "auto" for the display the meeting window is on. */
  barDisplay: string;
  /** Where the Screen and Report views open: docked to a side, or under the bar. */
  workspaceDock: "right" | "left" | "center";
  /** Display for the Screen and Report views: "same" as the bar, "other" when a second display exists, or a display id. */
  workspaceDisplay: string;
  /** Interface size: "auto" fits the display's resolution, or a zoom factor such as "1.15". */
  uiScale: string;
  /** System blur behind the panel: "auto" turns it on where it looks right (macOS). */
  glass: "auto" | "on" | "off";
  /** Panel background opacity, 0.3 - 1. */
  opacity: number;
  /** Your name, printed on reports. */
  interviewerName: string;
  /** Tell apart several voices on the call (a co-interviewer, an observer) so each can be named. */
  diarize: boolean;
  /** Folder holding `guides/` and `report-templates/`; empty for the app's own data folder. */
  libraryRoot: string;
  /** File name of the report template in the library. */
  reportTemplate: string;
  /** Forget the transcript and screen reads once the report is saved: the report is all that remains. */
  forgetAfterSave: boolean;
}

export const DEFAULT_CONFIG: Config = {
  keys: {},
  fastProvider: "anthropic",
  smartProvider: "anthropic",
  customUrl: "",
  deepgramKey: "",
  sttUrl: "",
  uiLanguage: "system",
  language: "guide",
  sttProvider: "deepgram-nova-3",
  fastModel: "claude-haiku-5-5",
  smartModel: "claude-opus-5-5",
  smartEffort: "medium",
  streamSafe: true,
  onMeeting: "prompt",
  watchScreen: true,
  captureSource: "meeting",
  autoSwitchView: true,
  barDisplay: "auto",
  workspaceDock: "right",
  workspaceDisplay: "same",
  uiScale: "auto",
  glass: "auto",
  opacity: 0.78,
  interviewerName: "",
  diarize: true,
  libraryRoot: "",
  reportTemplate: "default.md",
  forgetAfterSave: true,
};

export interface InsightItem {
  id: string;
  /** ms since the interview started. */
  at: number;
  insight: Insight;
  done: boolean;
  timing?: Timing;
}

interface State {
  ready: boolean;
  demo: boolean;
  tab: Tab;
  collapsed: boolean;
  listening: boolean;
  /** True when stream-safe is switched on but this build does not hide the window (debug builds). */
  captureHidingBlocked: boolean;
  config: Config;

  // ---- preparation ----
  /** The guide file's text, as loaded or edited. */
  guideSource: string;
  /** Its file name in the library ("" when not saved there). */
  guideName: string;
  /** The guide text differs from the library file. */
  guideDirty: boolean;
  library: { guides: LibraryEntry[]; templates: LibraryEntry[]; path: string };
  guide: Guide | null;
  guideError: string | null;
  candidateName: string;
  cv: string;
  jobOffer: string;
  brief: CandidateBrief | null;
  preparing: boolean;

  // ---- the interview ----
  /** True once the interview clock has started; stays true after stopping, until a new interview. */
  started: boolean;
  /** The utterance in progress, by participant id. */
  captions: Record<string, string>;
  /** Every voice heard, with the name and role you gave it. */
  participants: Participant[];
  turns: Turn[];
  insights: InsightItem[];
  plan: PlanState | null;
  /** The last thing seen on the candidate's shared screen. */
  screen: { observation: ScreenObservation; at: number } | null;
  /** Whether the candidate was sharing at the last read. */
  sharingNow: boolean;
  code: CodeSnapshot[];
  signals: IntegritySignal[];
  notes: { at: number; text: string }[];
  report: Report | null;
  reporting: boolean;
  /** The interview's length when the report was written. */
  reportDurationMs: number;
  /** The transcript was forgotten after saving the report: it can no longer be redrafted. */
  forgotten: boolean;
  /** The report template being edited in the Report view, or null when not editing. */
  templateDraft: string | null;

  // ---- environment ----
  meetingApps: MeetingTarget[];
  displays: DisplayInfo[];
  /** The meeting app currently in a call, as detected from microphone use. */
  meeting: MeetingTarget | null;
  /** Display the meeting window is on. */
  meetingDisplay: string | null;
  /** False where calls cannot be detected (Linux, browser preview). */
  meetingSupported: boolean;
  /** True while a meeting app reports that you are sharing your own screen. */
  sharing: boolean;
  /** An interview was about to start without a guide and the user has not decided yet. */
  guideGate: boolean;
  error: string | null;
  set: (patch: Partial<State>) => void;
}

const saved = <T>(key: string, fallback: T): T => {
  try {
    return (JSON.parse(localStorage.getItem(key) ?? "null") as T) ?? fallback;
  } catch {
    return fallback;
  }
};

export const INTERVIEW_RESET = {
  started: false,
  captions: {},
  participants: [],
  turns: [],
  insights: [],
  plan: null,
  screen: null,
  sharingNow: false,
  code: [],
  signals: [],
  notes: [],
  report: null,
  reporting: false,
  reportDurationMs: 0,
  forgotten: false,
  templateDraft: null,
} satisfies Partial<State>;

export const useStore = create<State>((set) => ({
  ready: false,
  demo: true,
  tab: "live",
  collapsed: true,
  listening: false,
  captureHidingBlocked: false,
  config: DEFAULT_CONFIG,
  guideSource: localStorage.getItem("coach.guide") ?? "",
  guideName: localStorage.getItem("coach.guideName") ?? "",
  guideDirty: false,
  library: { guides: [], templates: [], path: "" },
  guide: null,
  guideError: null,
  candidateName: localStorage.getItem("coach.candidate") ?? "",
  cv: localStorage.getItem("coach.cv") ?? "",
  jobOffer: localStorage.getItem("coach.jobOffer") ?? "",
  brief: saved<CandidateBrief | null>("coach.brief", null),
  preparing: false,
  ...INTERVIEW_RESET,
  meetingApps: [],
  displays: [],
  meeting: null,
  meetingDisplay: null,
  meetingSupported: false,
  sharing: false,
  guideGate: false,
  error: null,
  set,
}));
