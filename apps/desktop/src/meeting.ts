import { coach } from "./coach";
import { isTauri, native } from "./native";
import { useStore } from "./store";

const POLL_MS = 3000;
/** A call must be gone for this many polls before it counts as ended (apps release the microphone briefly). */
const END_AFTER_MISSES = 3;

/** Watches for a meeting app starting or ending a call, and reacts according to the settings. */
export function watchMeetings(): void {
  if (!isTauri) return;
  const { getState: get, setState: set } = useStore;
  let misses = 0;
  let ticks = 0;

  setInterval(() => {
    void (async () => {
      // Displays can be plugged in or rearranged at any time.
      if (ticks++ % 5 === 0) set({ displays: await native.listDisplays().catch(() => get().displays) });

      const { config } = get();
      if (config.onMeeting === "off") {
        if (get().meeting) set({ meeting: null });
        return;
      }
      const status = await native.meetingStatus().catch(() => null);
      if (!status) return;
      if (status.supported !== get().meetingSupported) set({ meetingSupported: status.supported });
      if (status.sharing !== get().sharing) set({ sharing: status.sharing });

      if (status.active) {
        misses = 0;
        const started = !get().meeting;
        if (started || status.display !== get().meetingDisplay) {
          set({ meeting: status.active, meetingDisplay: status.display ?? get().meetingDisplay });
        }
        // Without a transcription key there is nothing to start: the bar offers "Start" instead.
        if (started && config.onMeeting === "listen" && config.deepgramKey && !get().listening) {
          // Without a guide this raises the question instead of starting.
          await coach.toggleListening();
          if (get().listening) set({ tab: "live", collapsed: false });
        }
      } else if (get().meeting && ++misses >= END_AFTER_MISSES) {
        // The call is over: stop listening (the interview stays, for the report) and drop any
        // unanswered question about the guide.
        set({ meeting: null, guideGate: false });
        if (get().listening) await coach.toggleListening();
      }
    })();
  }, POLL_MS);
}
