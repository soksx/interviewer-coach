import { expect, test } from "bun:test";
import { BAR_SIZE, planLayout, type LayoutInput } from "../src/layoutPlan";

const laptop = { id: "0:0", x: 0, y: 0, width: 1920, height: 1080, scale: 1.25, primary: true };
const external = { id: "1920:0", x: 1920, y: 0, width: 2560, height: 1440, scale: 1, primary: false };

const base: LayoutInput = {
  collapsed: true,
  tab: "live",
  config: { barDisplay: "auto", workspaceDock: "right", workspaceDisplay: "same" },
  displays: [laptop, external],
  meetingDisplay: null,
  homeDisplay: null,
};

test("the collapsed bar sits at the top centre and follows the meeting's display", () => {
  expect(planLayout(base)).toEqual({ display: undefined, anchor: "top-center", ...BAR_SIZE });
  expect(planLayout({ ...base, meetingDisplay: external.id }).display).toBe(external.id);
  // An explicit choice wins over the meeting.
  const pinned = { ...base, meetingDisplay: external.id, config: { ...base.config, barDisplay: laptop.id } };
  expect(planLayout(pinned).display).toBe(laptop.id);
});

test("a chosen display that was unplugged is ignored", () => {
  const plan = planLayout({ ...base, displays: [laptop], homeDisplay: laptop.id, config: { ...base.config, barDisplay: external.id } });
  expect(plan.display).toBe(laptop.id);
});

test("glanceable views hang under the bar; the shared screen and the report dock to a side", () => {
  expect(planLayout({ ...base, collapsed: false }).anchor).toBe("top-center");
  const code = planLayout({ ...base, collapsed: false, tab: "screen", homeDisplay: laptop.id });
  expect(code).toEqual({ display: laptop.id, anchor: "right", width: 560, height: 0 });
  const left = planLayout({ ...base, collapsed: false, tab: "report", config: { ...base.config, workspaceDock: "left" } });
  expect(left.anchor).toBe("left");
  const under = planLayout({ ...base, collapsed: false, tab: "screen", config: { ...base.config, workspaceDock: "center" } });
  expect(under.anchor).toBe("top-center");
});

test("'another display' uses the second display, and falls back to the only one", () => {
  const config = { ...base.config, workspaceDisplay: "other" };
  const two = planLayout({ ...base, collapsed: false, tab: "screen", homeDisplay: laptop.id, config });
  expect(two.display).toBe(external.id);
  const one = planLayout({ ...base, collapsed: false, tab: "screen", homeDisplay: laptop.id, displays: [laptop], config });
  expect(one.display).toBe(laptop.id);
  // Collapsing brings the bar back to its own display.
  expect(planLayout({ ...base, homeDisplay: laptop.id, config }).display).toBe(laptop.id);
});

test("a fixed interface size is passed on; automatic leaves the choice to the display", () => {
  expect(planLayout(base).zoom).toBeUndefined();
  expect(planLayout({ ...base, config: { ...base.config, uiScale: "auto" } }).zoom).toBeUndefined();
  expect(planLayout({ ...base, config: { ...base.config, uiScale: "1.3" } }).zoom).toBe(1.3);
});
