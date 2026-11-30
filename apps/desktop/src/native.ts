import type { ImageInput } from "@coach/engine";
import { Channel, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { open, save } from "@tauri-apps/plugin-dialog";
import { t } from "./i18n";
import type { Config } from "./store";

/** False when the UI runs in a plain browser (`bun run dev`), where it falls back to demo behaviour. */
export const isTauri = "__TAURI_INTERNALS__" in window;

export interface MeetingTarget {
  id: string;
  label: string;
}

/** The system material behind the window: Apple's Liquid Glass, a plain blur, or nothing. */
export type Glass = "liquid" | "blur" | "none";

export interface DisplayInfo {
  /** "x:y" of the display's top-left corner in physical pixels. */
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  scale: number;
  primary: boolean;
}

/** A screenshot plus a small grayscale fingerprint for cheap change detection. */
export interface Screenshot extends ImageInput {
  thumb: number[];
}

export interface MeetingStatus {
  active: MeetingTarget | null;
  display: string | null;
  /** True while a meeting app shows its "you are sharing your screen" window. */
  sharing: boolean;
  supported: boolean;
}

export interface Placement {
  /** Display id; omitted to stay on the display the window is on. */
  display?: string;
  anchor: "top-center" | "right" | "left";
  /** Logical pixels. A height of 0 means as tall as the display allows. */
  width: number;
  height: number;
  /** Interface zoom (1 = 100%). Omitted to let the display's resolution decide. */
  zoom?: number;
}

export type AudioSource = "system" | "mic";

export type LibraryKind = "guides" | "report-templates";

export interface LibraryEntry {
  name: string;
  /** ms since 1970. */
  modified: number;
}

/** Browser preview: the library lives in localStorage. */
const previewLibrary = (kind: LibraryKind): Record<string, string> => JSON.parse(localStorage.getItem(`coach.library.${kind}`) ?? "{}") as Record<string, string>;
const savePreviewLibrary = (kind: LibraryKind, files: Record<string, string>) => localStorage.setItem(`coach.library.${kind}`, JSON.stringify(files));

export const native = {
  async loadConfig(): Promise<Partial<Config>> {
    if (!isTauri) return JSON.parse(localStorage.getItem("coach.config") ?? "{}") as Partial<Config>;
    return invoke<Partial<Config>>("load_config");
  },
  async saveConfig(config: Config): Promise<void> {
    if (!isTauri) return localStorage.setItem("coach.config", JSON.stringify(config));
    await invoke("save_config", { config });
  },
  /** Closes the app. In the browser preview there is nothing to close. */
  async quit(): Promise<void> {
    if (isTauri) await invoke("quit_app");
  },
  /** Resolves with whether the window is actually hidden from capture (never in debug builds). */
  async setStreamSafe(enabled: boolean): Promise<boolean> {
    return isTauri ? invoke<boolean>("set_stream_safe", { enabled }) : enabled;
  },
  /** Turns the system's glass material behind the window on or off; resolves with what is active. */
  async setNativeGlass(enabled: boolean, radius: number): Promise<Glass> {
    return isTauri ? invoke<Glass>("set_native_glass", { enabled, radius }) : "none";
  },
  /** Moves and resizes the overlay; resolves with the id of the display it ended up on. */
  async placeWindow(placement: Placement): Promise<string | null> {
    // Embedded in the eval replay viewer: tell it where the window would go, so it can show that.
    if (!isTauri && window.parent !== window) window.parent.postMessage({ type: "coach-layout", placement }, "*");
    return isTauri ? invoke<string>("place_window", { ...placement }) : null;
  },
  async listDisplays(): Promise<DisplayInfo[]> {
    return isTauri ? invoke<DisplayInfo[]>("list_displays") : [];
  },
  async meetingStatus(): Promise<MeetingStatus> {
    return isTauri ? invoke<MeetingStatus>("meeting_status") : { active: null, display: null, sharing: false, supported: false };
  },
  /** Captures the call window, where the candidate's shared screen is shown. */
  async captureMeeting(active?: string): Promise<Screenshot> {
    if (!isTauri) throw new Error(t("error.needDesktopCapture"));
    return invoke<Screenshot>("capture_meeting", { active });
  },
  /** Captures one display; without an id, the one under the mouse pointer. */
  async captureScreen(display?: string): Promise<Screenshot> {
    if (!isTauri) throw new Error(t("error.needDesktopCapture"));
    return invoke<Screenshot>("capture_screen", { display });
  },
  async detectMeetingApps(): Promise<MeetingTarget[]> {
    return isTauri ? invoke<MeetingTarget[]>("detect_meeting_apps") : [];
  },
  /** Lets the user pick a text file (guide, CV, job offer); returns its name and text. */
  async openText(title: string, extensions: string[]): Promise<{ name: string; text: string } | null> {
    if (!isTauri) throw new Error(t("error.needDesktopFiles"));
    const path = await open({ title, filters: [{ name: "Text", extensions }] });
    if (!path) return null;
    return { name: path.split(/[\\/]/).pop() ?? path, text: await invoke<string>("read_text", { path }) };
  },
  /** Asks where to save, and writes the text there. Resolves with false if cancelled. */
  async saveText(defaultName: string, contents: string): Promise<boolean> {
    if (!isTauri) {
      // Browser preview: download it.
      const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(new Blob([contents], { type: "text/markdown" })), download: defaultName });
      a.click();
      return true;
    }
    const path = await save({ defaultPath: defaultName, filters: [{ name: "Markdown", extensions: ["md"] }] });
    if (!path) return false;
    await invoke("write_text", { path, contents });
    return true;
  },
  // ---- library: guides and report templates as files ----
  async libraryList(root: string, kind: LibraryKind): Promise<LibraryEntry[]> {
    if (!isTauri) return Object.keys(previewLibrary(kind)).sort().map((name) => ({ name, modified: 0 }));
    return invoke<LibraryEntry[]>("library_list", { root, kind });
  },
  async libraryRead(root: string, kind: LibraryKind, name: string): Promise<string> {
    if (!isTauri) return previewLibrary(kind)[name] ?? "";
    return invoke<string>("library_read", { root, kind, name });
  },
  async libraryWrite(root: string, kind: LibraryKind, name: string, contents: string): Promise<void> {
    if (!isTauri) return savePreviewLibrary(kind, { ...previewLibrary(kind), [name]: contents });
    await invoke("library_write", { root, kind, name, contents });
  },
  async libraryDelete(root: string, kind: LibraryKind, name: string): Promise<void> {
    if (!isTauri) {
      const files = previewLibrary(kind);
      delete files[name];
      return savePreviewLibrary(kind, files);
    }
    await invoke("library_delete", { root, kind, name });
  },
  async libraryPath(root: string, kind: LibraryKind): Promise<string> {
    return isTauri ? invoke<string>("library_path", { root, kind }) : `(browser storage)/${kind}`;
  },
  /** Starts capture and delivers 16 kHz mono PCM16 chunks. Resolves with the sample rate. */
  async startAudio(source: AudioSource, onPcm: (chunk: ArrayBuffer) => void): Promise<number> {
    const onAudio = new Channel<ArrayBuffer>();
    onAudio.onmessage = onPcm;
    return invoke<number>("start_audio", { source, onAudio });
  },
  async stopAudio(source: AudioSource): Promise<void> {
    if (isTauri) await invoke("stop_audio", { source });
  },
  onHotkey(handler: (name: "collapse" | "snapshot") => void): () => void {
    if (!isTauri) return () => {};
    const unlisten = listen<"collapse" | "snapshot">("hotkey", (e) => handler(e.payload));
    return () => void unlisten.then((off) => off());
  },
};
