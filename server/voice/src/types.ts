/**
 * T-50 hosted voice: the server side of the two provider interfaces. The
 * browser's Web Speech API (app/web/party/src/voice) is the default and needs
 * no key; these adapters are the quality path and stay OFF until their keys
 * exist. Audio is never stored: a clip goes to the provider and is dropped.
 */

export interface Transcript {
  text: string;
  /** Seconds of audio the provider billed (when it says). */
  seconds?: number;
}

export interface SpeechToText {
  readonly name: string;
  /** One push-to-talk clip (the friend released the mic) to text. */
  transcribe(audio: Uint8Array, mime: string, opts?: { lang?: string }): Promise<Transcript>;
}

export interface Speech {
  audio: Uint8Array;
  mime: string;
}

export interface TextToSpeech {
  readonly name: string;
  /** The provider voices this adapter picks from, in a fixed order. */
  readonly voices: readonly string[];
  speak(text: string, voice: string): Promise<Speech>;
}

export type Fetch = typeof fetch;

export class VoiceError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}
