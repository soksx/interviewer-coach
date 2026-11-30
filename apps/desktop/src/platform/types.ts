export type PlatformId = "mac" | "win" | "linux";

export type ShortcutName = "hide" | "collapse" | "snapshot";

/**
 * What the interface needs to know about an operating system. One file per system in this
 * folder implements it; `index.ts` picks the one that is running.
 *
 * The native half (window, audio, capture, tray) is the `Platform` trait in
 * `src-tauri/src/platform`, with the same folder-per-system layout.
 */
export interface PlatformUi {
  id: PlatformId;
  /** Corner radius of the shell, in logical pixels; also given to the system blur so the two match. */
  shellRadius: number;
  /** Whether the "Automatic" blur setting turns the system's glass on. */
  glassByDefault: boolean;
  /** Shows a setting-specific hint under the blur option, when the system has a caveat. */
  glassHint?: "settings.glassHintWin";
  /**
   * Global shortcuts as "Control+Shift+KeyS". Imported from the file the native side registers
   * them from, so what is shown is what is registered.
   */
  shortcuts: Record<ShortcutName, string>;
  /** Writes modifiers as symbols with no separator ("⌃⇧S") instead of names ("Ctrl+Shift+S"). */
  modifierSymbols: boolean;
}
