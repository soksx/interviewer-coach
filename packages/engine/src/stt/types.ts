export interface SttOptions {
  apiKey: string;
  /** A self-hosted server to use instead of the provider's cloud, e.g. "wss://stt.example.com". */
  baseUrl?: string;
  sampleRate: number;
  /** Language code from `sttLanguage()`: a pack code such as "es", or "multi" for code-switching. */
  language: string;
  /** Domain terms to boost (company, product and technology names). */
  keyterms?: string[];
}

export interface SttHandlers {
  onOpen?(): void;
  /** Interim hypothesis for the utterance in progress; replaces the previous partial. */
  onPartial(text: string): void;
  /** Finalized segment. `endOfTurn` is true when the speaker paused long enough to be done. */
  onFinal(text: string, endOfTurn: boolean): void;
  onError(message: string): void;
  onClose?(): void;
}

export interface SttStream {
  /** 16-bit little-endian mono PCM at the configured sample rate. */
  send(pcm: ArrayBuffer | ArrayBufferView<ArrayBuffer>): void;
  close(): void;
}

/** Add a provider by implementing this and registering it in `stt/index.ts`. */
export interface SttProvider {
  id: string;
  label: string;
  open(opts: SttOptions, handlers: SttHandlers): SttStream;
}
