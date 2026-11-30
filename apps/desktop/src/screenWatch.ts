import { captureShared, coach } from "./coach";
import { isTauri } from "./native";
import { useStore } from "./store";

const INTERVAL_MS = 4000;
/** Shortest time between two captures sent for reading. */
const MIN_GAP_MS = 8000;
/** While code or a diagram is shared, it is re-read this often even if the fingerprint barely moves: typing changes few pixels. */
const WORK_REFRESH_MS = 15000;
/** Otherwise the screen is re-read this often, so a subtle change is not missed for long. */
const REFRESH_MS = 45000;
/** Mean brightness difference (0-255) between two fingerprints that counts as "the screen changed". */
const CHANGED = 2.5;
/** Below this difference between consecutive captures the screen is considered at rest (not mid-scroll). */
const AT_REST = 1.0;

function difference(a: number[], b: number[]): number {
  if (a.length !== b.length || !a.length) return 255;
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i]! - b[i]!);
  return sum / a.length;
}

/**
 * Follows the candidate's shared screen. While listening, captures the call window every few
 * seconds and compares a small fingerprint locally; when it changed and came to rest (or code is
 * being written), the capture is read by the vision model. Unchanged screens cost nothing.
 */
export function watchScreen(): void {
  if (!isTauri) return;
  const get = useStore.getState;
  let analyzed: number[] | null = null;
  let previous: number[] | null = null;
  let analyzedAt = 0;
  let busy = false;

  setInterval(() => {
    void (async () => {
      const s = get();
      if (!(s.config.watchScreen && !s.demo && s.listening)) {
        analyzed = previous = null;
        return;
      }
      if (busy) return;
      busy = true;
      try {
        const shot = await captureShared();
        const atRest = previous !== null && difference(previous, shot.thumb) < AT_REST;
        previous = shot.thumb;
        const now = Date.now();
        const working = s.sharingNow && (s.screen?.observation.kind === "code" || s.screen?.observation.kind === "diagram");
        const refresh = working ? WORK_REFRESH_MS : REFRESH_MS;
        const changed = analyzed === null || difference(analyzed, shot.thumb) >= CHANGED || now - analyzedAt >= refresh;
        if (changed && (atRest || working) && now - analyzedAt >= MIN_GAP_MS) {
          analyzed = shot.thumb;
          analyzedAt = now;
          await coach.observeScreen(shot);
        }
      } catch {
        // No call window right now (another tab in front, call not started): retried on the next tick.
      } finally {
        busy = false;
      }
    })();
  }, INTERVAL_MS);
}
