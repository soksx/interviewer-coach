import type { MessageKey, Translate } from "../i18n";
import { linux } from "./linux";
import { mac } from "./mac";
import type { PlatformId, PlatformUi, ShortcutName } from "./types";
import { win } from "./win";

export type { PlatformId, PlatformUi, ShortcutName } from "./types";

const ALL: Record<PlatformId, PlatformUi> = { mac, win, linux };

/** The operating system the interface is running on. `?platform=` overrides it in the browser preview. */
function detect(): PlatformId {
  const forced = new URLSearchParams(location.search).get("platform");
  if (forced === "mac" || forced === "win" || forced === "linux") return forced;
  const ua = navigator.userAgent;
  return /Mac/i.test(ua) ? "mac" : /Windows/i.test(ua) ? "win" : "linux";
}

/** Everything the interface does differently per operating system. Ask this, not the system's name. */
export const platform: PlatformUi = ALL[detect()];

export const SHORTCUT_NAMES: ShortcutName[] = ["hide", "collapse", "snapshot"];

const SYMBOLS: Record<string, string> = { Control: "⌃", Shift: "⇧", Alt: "⌥", Super: "⌘" };
const NAMES: Record<string, MessageKey> = { Control: "key.ctrl", Shift: "key.shift", Space: "key.space" };

/** A shortcut as the platform writes it, in the app language: "Ctrl+Mayús+Espacio", "⌃⇧S". */
export function shortcutLabel(name: ShortcutName, t: Translate, ui: PlatformUi = platform): string {
  const parts = ui.shortcuts[name].split("+").map((part) => {
    if (ui.modifierSymbols && SYMBOLS[part]) return SYMBOLS[part];
    if (NAMES[part]) return t(NAMES[part]);
    if (part === "Backslash") return "\\";
    return part.replace(/^Key/, "");
  });
  return parts.join(ui.modifierSymbols ? "" : "+");
}
