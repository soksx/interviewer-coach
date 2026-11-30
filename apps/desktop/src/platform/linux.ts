import shortcuts from "../../src-tauri/src/platform/linux/shortcuts.json";
import type { PlatformUi } from "./types";

/** Linux: the Windows layout, without a system blur. */
export const linux: PlatformUi = {
  id: "linux",
  shellRadius: 12,
  glassByDefault: false,
  shortcuts,
  modifierSymbols: false,
};
