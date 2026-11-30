import { sttBase } from "./base.ts";
import type { SttHandlers, SttOptions, SttProvider, SttStream } from "./types.ts";

interface DeepgramResult {
  type: string;
  is_final?: boolean;
  speech_final?: boolean;
  channel?: { alternatives?: { transcript?: string; words?: { speaker?: number }[] }[] };
  description?: string;
}

/** The diarized speaker who said most of the words, or undefined when diarization is off. */
export function dominantSpeaker(words: { speaker?: number }[] | undefined): number | undefined {
  const counts = new Map<number, number>();
  for (const w of words ?? []) if (w.speaker !== undefined) counts.set(w.speaker, (counts.get(w.speaker) ?? 0) + 1);
  let best: number | undefined;
  for (const [speaker, n] of counts) if (best === undefined || n > counts.get(best)!) best = speaker;
  return best;
}

/**
 * Deepgram Nova-3 over the streaming WebSocket API.
 * Interim results give word-by-word partials; `endpointing` closes a turn after a short pause.
 */
export const deepgram: SttProvider = {
  id: "deepgram-nova-3",
  label: "Deepgram Nova-3",
  open(opts: SttOptions, h: SttHandlers): SttStream {
    const params = new URLSearchParams({
      model: "nova-3",
      language: opts.language,
      encoding: "linear16",
      sample_rate: String(opts.sampleRate),
      channels: "1",
      interim_results: "true",
      smart_format: "true",
      endpointing: "300",
      utterance_end_ms: "1000",
      vad_events: "true",
    });
    for (const term of (opts.keyterms ?? []).slice(0, 50)) params.append("keyterm", term);
    if (opts.diarize) params.set("diarize", "true");

    // Browsers cannot set headers on a WebSocket, so the key travels as a subprotocol.
    const ws = new WebSocket(`${sttBase(opts.baseUrl)}/v1/listen?${params}`, opts.apiKey ? ["token", opts.apiKey] : undefined);
    ws.binaryType = "arraybuffer";
    const queue: (ArrayBuffer | ArrayBufferView<ArrayBuffer>)[] = [];
    let keepAlive: ReturnType<typeof setInterval> | undefined;
    /** Finalized text since the last end of turn, flushed if Deepgram signals UtteranceEnd. */
    let pending = false;

    ws.onopen = () => {
      for (const chunk of queue.splice(0)) ws.send(chunk);
      keepAlive = setInterval(() => ws.readyState === WebSocket.OPEN && ws.send('{"type":"KeepAlive"}'), 5000);
      h.onOpen?.();
    };
    ws.onmessage = (ev) => {
      if (typeof ev.data !== "string") return;
      let msg: DeepgramResult;
      try {
        msg = JSON.parse(ev.data) as DeepgramResult;
      } catch {
        return;
      }
      if (msg.type === "Results") {
        const alt = msg.channel?.alternatives?.[0];
        const text = alt?.transcript ?? "";
        const voice = dominantSpeaker(alt?.words);
        if (msg.is_final) {
          if (text) h.onFinal(text, !!msg.speech_final, voice);
          else if (msg.speech_final && pending) h.onFinal("", true);
          pending = !!text && !msg.speech_final;
        } else if (text) {
          h.onPartial(text, voice);
        }
      } else if (msg.type === "UtteranceEnd" && pending) {
        // Noise can keep endpointing from firing; the word-gap based UtteranceEnd is the fallback.
        pending = false;
        h.onFinal("", true);
      } else if (msg.type === "Error") {
        h.onError(msg.description ?? "Deepgram error");
      }
    };
    ws.onerror = () => h.onError("Speech-to-text connection failed (check the Deepgram API key).");
    ws.onclose = () => {
      clearInterval(keepAlive);
      h.onClose?.();
    };

    return {
      send(pcm) {
        if (ws.readyState === WebSocket.OPEN) ws.send(pcm);
        else if (ws.readyState === WebSocket.CONNECTING && queue.length < 200) queue.push(pcm);
      },
      close() {
        clearInterval(keepAlive);
        if (ws.readyState === WebSocket.OPEN) ws.send('{"type":"CloseStream"}');
        ws.close();
      },
    };
  },
};
