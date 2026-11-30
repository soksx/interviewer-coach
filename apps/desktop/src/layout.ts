import { planLayout } from "./layoutPlan";
import { native } from "./native";
import { useStore } from "./store";

let homeDisplay: string | null = null;
let lastPlan = "";

async function apply(): Promise<void> {
  const s = useStore.getState();
  const plan = planLayout({ ...s, homeDisplay });
  const key = JSON.stringify(plan);
  if (key === lastPlan) return;
  lastPlan = key;
  const used = await native.placeWindow(plan).catch(() => null);
  // Remember where the bar lives, so it returns there after a trip to another display.
  if (used && plan.anchor === "top-center") homeDisplay = used;
}

/** Keeps the window's position and size in step with what is being shown. */
export function watchLayout(): void {
  void apply();
  useStore.subscribe(() => void apply());
}
