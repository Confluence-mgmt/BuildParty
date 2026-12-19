/**
 * T-50 voice buddies: the two provider interfaces the client talks to.
 *
 * SpeechToText streams a transcript while the friend holds the mic (partials
 * for the live preview, one final on stop). TextToSpeech reads a buddy's reply
 * in that buddy's own voice. The default providers are the browser's Web Speech
 * API (no key); the hosted ones (server/voice) are off until keys exist.
 */

export type VoiceErrorKind = "denied" | "no-mic" | "network" | "unsupported" | "failed";

export interface SttEvents {
  /** The transcript so far (final words plus the current guess). */
  onPartial(text: string): void;
  /** Called once per start(), after stop(), with everything that was heard ("" when nothing). */
  onFinal(text: string): void;
  onError(kind: VoiceErrorKind): void;
}

export interface SpeechToText {
  readonly kind: "browser" | "hosted";
  start(events: SttEvents): void;
  /** Stop listening and deliver the final transcript. */
  stop(): void;
  /** Stop listening and drop what was heard. */
  abort(): void;
}

export interface SpeakOptions {
  /** Stable key of the buddy speaking (its name): picks the same voice every time. */
  voiceKey: string;
  onEnd?: () => void;
}

export interface TextToSpeech {
  readonly kind: "browser" | "hosted";
  speak(text: string, opts: SpeakOptions): void;
  /** Barge-in and mute: stop speaking now and drop anything queued. */
  cancel(): void;
  speaking(): boolean;
}

export type SttChoice = "hosted" | "browser" | "none";
export type TtsChoice = "hosted" | "browser" | "none";
