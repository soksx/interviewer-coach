import { sttBase } from "./base.ts";
import type { SttHandlers, SttOptions, SttProvider, SttStream } from "./types.ts";

interface FluxMessage {
  type: string;
  event?: "Update" | "StartOfTurn" | "EagerEndOfTurn" | "TurnResumed" | "EndOfTurn";
  transcript?: string;
  description?: string;
}

/**
 * Deepgram Flux (`/v2/listen`): the model itself decides when a turn has ended, instead of a
 * fixed silence timer, which is what makes it the fastest option for turn-taking.
 */
export const deepgramFlux: SttProvider = {
  id: "deepgram-flux",
  label: "Deepgram Flux",
  open(opts: SttOptions, h: SttHandlers): SttStream {
    const english = opts.language === "en";
    const params = new URLSearchParams({
      model: english ? "flux-general-en" : "flux-general-multi",
      encoding: "linear16",
      sample_rate: String(opts.sampleRate),
      eot_threshold: "0.7",
      // Upper bound on the wait when the model is unsure the speaker has finished.
      eot_timeout_ms: "3000",
    });
    if (!english && opts.language !== "multi") params.append("language_hint", opts.language);
    for (const term of (opts.keyterms ?? []).slice(0, 50)) params.append("keyterm", term);

    // Browsers cannot set headers on a WebSocket, so the key travels as a subprotocol.
    const ws = new WebSocket(`${sttBase(opts.baseUrl)}/v2/listen?${params}`, opts.apiKey ? ["token", opts.apiKey] : undefined);
    ws.binaryType = "arraybuffer";
    const queue: (ArrayBuffer | ArrayBufferView<ArrayBuffer>)[] = [];

    ws.onopen = () => {
      for (const chunk of queue.splice(0)) ws.send(chunk);
      h.onOpen?.();
    };
    ws.onmessage = (ev) => {
      if (typeof ev.data !== "string") return;
      let msg: FluxMessage;
      try {
        msg = JSON.parse(ev.data) as FluxMessage;
      } catch {
        return;
      }
      if (msg.type === "TurnInfo") {
        const text = msg.transcript ?? "";
        if (msg.event === "EndOfTurn") {
          if (text) h.onFinal(text, true);
        } else if (text) {
          h.onPartial(text);
        }
      } else if (msg.type === "Error") {
        h.onError(msg.description ?? "Deepgram Flux error");
      }
    };
    ws.onerror = () => h.onError("Speech-to-text connection failed (check the Deepgram API key).");
    ws.onclose = () => h.onClose?.();

    return {
      send(pcm) {
        if (ws.readyState === WebSocket.OPEN) ws.send(pcm);
        else if (ws.readyState === WebSocket.CONNECTING && queue.length < 200) queue.push(pcm);
      },
      close() {
        if (ws.readyState === WebSocket.OPEN) ws.send('{"type":"CloseStream"}');
        ws.close();
      },
    };
  },
};
