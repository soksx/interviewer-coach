import type { DisplayInfo, Placement } from "./native";
import type { Config, Tab } from "./store";

/** The slim bar that is always present at the top centre of a display. */
export const BAR_SIZE = { width: 580, height: 46 };

/** Panel sizes (logical pixels) when a view hangs under the bar. */
const CENTER_SIZE: Record<Tab, { width: number; height: number }> = {
  live: { width: 640, height: 470 },
  plan: { width: 640, height: 600 },
  prepare: { width: 680, height: 640 },
  settings: { width: 640, height: 680 },
  screen: { width: 760, height: 660 },
  report: { width: 760, height: 720 },
};

/** Views that need room: they dock to a side of the display (or another display). */
export const WORKSPACE_TABS: Tab[] = ["screen", "report"];

const DOCK_WIDTH = 560;

export interface LayoutInput {
  collapsed: boolean;
  tab: Tab;
  config: Pick<Config, "barDisplay" | "workspaceDock" | "workspaceDisplay"> & Partial<Pick<Config, "uiScale">>;
  displays: DisplayInfo[];
  /** Display the meeting window is on, when a meeting was detected. */
  meetingDisplay: string | null;
  /** Display the bar was last placed on. */
  homeDisplay: string | null;
}

/**
 * Decides where the overlay goes.
 *
 * - The bar and the glanceable views (live, plan, preparation, settings) sit at the top centre of
 *   the bar's display: the chosen one, else the display with the meeting, else wherever it is.
 * - The shared screen and the report need room and must not cover the call, so they dock to a
 *   side, optionally on another display. With a single display every option resolves to it.
 */
export function planLayout(input: LayoutInput): Placement {
  const { config, displays } = input;
  const connected = (id: string | null | undefined) => (id && displays.some((d) => d.id === id) ? id : undefined);
  const barDisplay = connected(config.barDisplay) ?? connected(input.meetingDisplay) ?? connected(input.homeDisplay);

  // A fixed size from the settings; otherwise the app picks one from the display's resolution.
  const fixed = Number(config.uiScale);
  const zoom = Number.isFinite(fixed) && fixed > 0 ? fixed : undefined;

  if (input.collapsed) return { display: barDisplay, anchor: "top-center", ...BAR_SIZE, zoom };

  const workspace = WORKSPACE_TABS.includes(input.tab);
  if (!workspace || config.workspaceDock === "center") {
    return { display: barDisplay, anchor: "top-center", ...CENTER_SIZE[input.tab], zoom };
  }

  let display = barDisplay;
  if (config.workspaceDisplay === "other") {
    // "Another display" is relative to the bar's; with one display this stays on it.
    const reference = barDisplay ?? displays.find((d) => d.primary)?.id;
    display = displays.find((d) => d.id !== reference)?.id ?? barDisplay;
  } else if (config.workspaceDisplay !== "same") {
    display = connected(config.workspaceDisplay) ?? barDisplay;
  }
  return { display, anchor: config.workspaceDock, width: DOCK_WIDTH, height: 0, zoom };
}
