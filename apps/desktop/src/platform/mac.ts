import shortcuts from "../../src-tauri/src/platform/macos/shortcuts.json";
import type { PlatformUi } from "./types";

/** macOS: a floating capsule of system glass, capsule-shaped controls, shortcuts as symbols. */
export const mac: PlatformUi = {
  id: "mac",
  shellRadius: 22,
  glassByDefault: true,
  shortcuts,
  modifierSymbols: true,
};
