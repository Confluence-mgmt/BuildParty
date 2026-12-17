/**
 * T-50 voice controller: push-to-talk, the buddy's spoken reply, auto-mute and
 * barge-in, with no React in it so the rules are unit-tested on their own.
 */
import { PROTOCOL_VERSION, type ClientMessage } from "@buildparty/protocol";
import type { SpeechToText, TextToSpeech, VoiceErrorKind } from "./types";

export interface VoiceState {
  listening: boolean;
  /** Live transcript while the mic is on. */
  preview: string;
  speaking: boolean;
  muted: boolean;
  error?: VoiceErrorKind;
}

const MUTE_KEY = "buildparty.voiceMuted";

export const ERROR_TEXT: Record<VoiceErrorKind, string> = {
  denied: "The mic is blocked. Allow it in the browser's site settings, or type instead.",
  "no-mic": "No microphone found. Type instead.",
  network: "Voice lost its connection. Try again or type.",
  unsupported: "Talking isn't available in this browser, so type instead.",
  failed: "Voice didn't work that time. Try again or type.",
};

export class VoiceController {
  private state: VoiceState;
  private listeners = new Set<(s: VoiceState) => void>();

  constructor(
    private readonly deps: {
      stt?: SpeechToText;
      tts?: TextToSpeech;
      /** Where a finished transcript goes: chat-to-buddy. */
      send: (msg: ClientMessage) => void;
      storage?: Pick<Storage, "getItem" | "setItem">;
    },
  ) {
    let muted = false;
    try {
      muted = deps.storage?.getItem(MUTE_KEY) === "1";
    } catch {
      /* private mode */
    }
    this.state = { listening: false, preview: "", speaking: false, muted };
  }

  get(): VoiceState {
    return this.state;
  }

  subscribe(fn: (s: VoiceState) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private set(patch: Partial<VoiceState>) {
    this.state = { ...this.state, ...patch };
    for (const fn of this.listeners) fn(this.state);
  }

  /** Mic down. Barge-in: the buddy stops talking the moment the friend starts. */
  startListening(): void {
    const { stt } = this.deps;
    if (!stt) return this.set({ error: "unsupported" });
    if (this.state.listening) return;
    this.bargeIn();
    this.set({ listening: true, preview: "", error: undefined });
    stt.start({
      onPartial: (text) => {
        if (text.trim()) this.bargeIn();
        this.set({ preview: text });
      },
      onFinal: (text) => {
        this.set({ listening: false, preview: "" });
        const t = text.trim();
        if (t) this.deps.send({ v: PROTOCOL_VERSION, type: "chat-to-buddy", text: t.slice(0, 4000), via: "voice" });
      },
      onError: (kind) => this.set({ error: kind, ...(kind === "denied" || kind === "unsupported" || kind === "no-mic" ? { listening: false } : {}) }),
    });
  }

  /** Mic up: send what was heard. */
  stopListening(): void {
    if (!this.state.listening) return;
    this.deps.stt?.stop();
  }

  /** Drop what was heard (e.g. the friend slid off the button). */
  cancelListening(): void {
    if (!this.state.listening) return;
    this.deps.stt?.abort();
    this.set({ listening: false, preview: "" });
  }

  /** A buddy-say arrived: read it aloud unless muted or the friend is talking. */
  buddySaid(text: string, voiceKey: string): void {
    const { tts } = this.deps;
    if (!tts || this.state.muted || this.state.listening || !text.trim()) return;
    this.set({ speaking: true });
    try {
      tts.speak(text, {
        voiceKey,
        onEnd: () => {
          if (!tts.speaking()) this.set({ speaking: false });
        },
      });
    } catch {
      // Speech is extra: a browser quirk must never break the chat.
      this.set({ speaking: false });
    }
  }

  /** Stops the buddy mid-sentence. */
  bargeIn(): void {
    if (this.deps.tts && (this.state.speaking || this.deps.tts.speaking())) {
      try {
        this.deps.tts.cancel();
      } catch {
        /* nothing playing after all */
      }
      this.set({ speaking: false });
    }
  }

  setMuted(muted: boolean): void {
    if (muted) this.bargeIn();
    try {
      this.deps.storage?.setItem(MUTE_KEY, muted ? "1" : "0");
    } catch {
      /* private mode */
    }
    this.set({ muted });
  }

  dispose(): void {
    this.cancelListening();
    this.bargeIn();
    this.listeners.clear();
  }
}
