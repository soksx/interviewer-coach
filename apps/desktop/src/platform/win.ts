import shortcuts from "../../src-tauri/src/platform/windows/shortcuts.json";
import type { PlatformUi } from "./types";

/** Windows: a bar attached to the top edge. Acrylic has square corners, so it is opt-in. */
export const win: PlatformUi = {
  id: "win",
  shellRadius: 12,
  glassByDefault: false,
  glassHint: "settings.glassHintWin",
  shortcuts,
  modifierSymbols: false,
};
