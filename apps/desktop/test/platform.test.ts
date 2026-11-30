import { beforeAll, expect, test } from "bun:test";
import { en } from "../src/i18n/en";
import { es } from "../src/i18n/es";
import type { Translate } from "../src/i18n";

type PlatformModule = typeof import("../src/platform");
let p: PlatformModule;
let systems: Record<string, PlatformModule["platform"]>;

beforeAll(async () => {
  // The module detects the system from the browser; give it one.
  Object.assign(globalThis, { location: { search: "?platform=mac" }, navigator: { userAgent: "" } });
  p = await import("../src/platform");
  systems = {
    mac: (await import("../src/platform/mac")).mac,
    win: (await import("../src/platform/win")).win,
    linux: (await import("../src/platform/linux")).linux,
  };
});

const english: Translate = (key) => en[key];
const spanish: Translate = (key) => es[key];

test("the forced platform is the one in use", () => {
  expect(p.platform.id).toBe("mac");
});

test("shortcuts are written the way each system writes them, in the app language", () => {
  expect(p.shortcutLabel("hide", english, systems.mac)).toBe("⌃⇧H");
  expect(p.shortcutLabel("collapse", spanish, systems.mac)).toBe("⌃⇧Espacio");
  expect(p.shortcutLabel("hide", english, systems.win)).toBe("Ctrl+Shift+\\");
  expect(p.shortcutLabel("collapse", spanish, systems.win)).toBe("Ctrl+Mayús+Espacio");
  expect(p.shortcutLabel("snapshot", english, systems.linux)).toBe("Ctrl+Shift+S");
});

test("every system defines every shortcut, with modifiers and one key", () => {
  for (const ui of Object.values(systems)) {
    for (const name of p.SHORTCUT_NAMES) {
      expect(ui.shortcuts[name]).toMatch(/^((Control|Shift|Alt|Super)\+)+[A-Z][A-Za-z0-9]*$/);
    }
  }
});
