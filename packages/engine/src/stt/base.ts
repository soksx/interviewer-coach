/** WebSocket root for Deepgram: its cloud, or a self-hosted server given as ws(s):// or http(s)://. */
export function sttBase(baseUrl?: string): string {
  const url = (baseUrl ?? "").trim().replace(/\/+$/, "");
  return url ? url.replace(/^http/, "ws") : "wss://api.deepgram.com";
}
