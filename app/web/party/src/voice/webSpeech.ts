/**
 * T-50 default providers: the browser's own Web Speech API, no key needed.
 * SpeechRecognition (Chrome, Edge, Safari; prefixed as webkitSpeechRecognition)
 * and speechSynthesis (every current browser). Feature-detected in select.ts.
 */
import { chunkForSpeech, pickVoice } from "./voicePick";
import type { SpeakOptions, SpeechToText, SttEvents, TextToSpeech, VoiceErrorKind } from "./types";

/* Minimal shapes of the Web Speech API (lib.dom does not ship SpeechRecognition). */
interface RecognitionAlternative {
  transcript: string;
}
interface RecognitionResult {
  readonly isFinal: boolean;
  readonly length: number;
  [i: number]: RecognitionAlternative;
}
interface RecognitionEvent {
  readonly resultIndex: number;
  readonly results: { readonly length: number; [i: number]: RecognitionResult };
}
export interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: RecognitionEvent) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  onspeechstart?: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
export type RecognitionCtor = new () => Recognition;

type SpeechWindow = {
  SpeechRecognition?: RecognitionCtor;
  webkitSpeechRecognition?: RecognitionCtor;
  speechSynthesis?: SpeechSynthesis;
  SpeechSynthesisUtterance?: typeof SpeechSynthesisUtterance;
  navigator?: Navigator;
};

export function recognitionCtor(win: unknown = globalThis): RecognitionCtor | undefined {
  const w = win as SpeechWindow;
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
}

export function hasSynthesis(win: unknown = globalThis): boolean {
  const w = win as SpeechWindow;
  return !!w.speechSynthesis && typeof w.SpeechSynthesisUtterance === "function";
}

function pageLang(win: unknown): string {
  const nav = (win as SpeechWindow).navigator;
  return nav?.language || "en-US";
}

function errorKind(code: string): VoiceErrorKind | undefined {
  if (code === "not-allowed" || code === "service-not-allowed") return "denied";
  if (code === "audio-capture") return "no-mic";
  if (code === "network") return "network";
  if (code === "no-speech" || code === "aborted") return undefined; // silence is not an error
  return "failed";
}

/** Push-to-talk on the browser's recognizer, with interim results for the live preview. */
export class WebSpeechStt implements SpeechToText {
  readonly kind = "browser" as const;
  private rec?: Recognition;
  private finalText = "";
  private interim = "";
  private dropped = false;
  private delivered = false;

  constructor(
    private readonly win: unknown = globalThis,
    private readonly onSpeech?: () => void,
  ) {}

  start(events: SttEvents): void {
    const Ctor = recognitionCtor(this.win);
    if (!Ctor) {
      events.onError("unsupported");
      return;
    }
    this.rec?.abort();
    const rec = new Ctor();
    this.rec = rec;
    this.finalText = "";
    this.interim = "";
    this.dropped = false;
    this.delivered = false;
    rec.lang = pageLang(this.win);
    rec.continuous = true;
    rec.interimResults = true;
    rec.onspeechstart = () => this.onSpeech?.();
    rec.onresult = (e) => {
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (!r) continue;
        const t = r[0]?.transcript ?? "";
        if (r.isFinal) this.finalText = join(this.finalText, t);
        else interim = join(interim, t);
      }
      this.interim = interim;
      const text = join(this.finalText, this.interim);
      if (text) this.onSpeech?.();
      events.onPartial(text);
    };
    rec.onerror = (e) => {
      const kind = errorKind(e.error);
      if (kind) events.onError(kind);
    };
    rec.onend = () => {
      if (this.rec !== rec || this.delivered) return;
      this.delivered = true;
      this.rec = undefined;
      events.onFinal(this.dropped ? "" : join(this.finalText, this.interim));
    };
    try {
      rec.start();
    } catch {
      events.onError("failed");
    }
  }

  stop(): void {
    this.rec?.stop();
  }

  abort(): void {
    this.dropped = true;
    this.rec?.abort();
  }
}

const join = (a: string, b: string) => [a.trim(), b.trim()].filter(Boolean).join(" ");

/** Reads replies with speechSynthesis, one stable voice per buddy. */
export class WebSpeechTts implements TextToSpeech {
  readonly kind = "browser" as const;
  private queue = 0;
  private generation = 0;

  constructor(private readonly win: unknown = globalThis) {}

  private get synth(): SpeechSynthesis | undefined {
    return (this.win as SpeechWindow).speechSynthesis;
  }

  speak(text: string, opts: SpeakOptions): void {
    const synth = this.synth;
    const Utterance = (this.win as SpeechWindow).SpeechSynthesisUtterance;
    if (!synth || !Utterance) return;
    respectSilentMode(this.win);
    const style = pickVoice(synth.getVoices(), opts.voiceKey, pageLang(this.win));
    const chunks = chunkForSpeech(text);
    if (chunks.length === 0) return opts.onEnd?.();
    const gen = this.generation;
    this.queue += chunks.length;
    chunks.forEach((chunk, i) => {
      const u = new Utterance(chunk);
      if (style.voice) u.voice = style.voice;
      u.lang = style.voice?.lang ?? pageLang(this.win);
      u.pitch = style.pitch;
      u.rate = style.rate;
      const done = () => {
        if (gen !== this.generation) return;
        this.queue = Math.max(0, this.queue - 1);
        if (i === chunks.length - 1) opts.onEnd?.();
      };
      u.onend = done;
      u.onerror = done;
      synth.speak(u);
    });
  }

  cancel(): void {
    this.generation++;
    this.queue = 0;
    this.synth?.cancel();
  }

  speaking(): boolean {
    return this.queue > 0 || !!this.synth?.speaking;
  }
}

/**
 * Safari 16.4+ (navigator.audioSession): "ambient" audio follows the phone's
 * silent switch. Other browsers have no API for it; the mute toggle covers them.
 */
export function respectSilentMode(win: unknown = globalThis): void {
  const nav = (win as SpeechWindow).navigator as (Navigator & { audioSession?: { type: string } }) | undefined;
  try {
    if (nav?.audioSession) nav.audioSession.type = "ambient";
  } catch {
    /* not settable here */
  }
}
