/**
 * T-50 quality adapters, client side: OFF by default. They talk to the party
 * server's /voice routes (server/voice), which hold the provider keys. The
 * client only asks for /voice/config when the build sets VITE_VOICE_HOSTED=1,
 * so a default build never makes the request.
 */
import { respectSilentMode } from "./webSpeech";
import type { SpeakOptions, SpeechToText, SttEvents, TextToSpeech } from "./types";

export interface HostedVoiceConfig {
  stt: string | null;
  tts: string | null;
}

export async function loadHostedConfig(
  base: string,
  enabled: boolean,
  fetcher: typeof fetch = globalThis.fetch,
): Promise<HostedVoiceConfig | undefined> {
  if (!enabled || !fetcher) return undefined;
  try {
    const r = await fetcher(`${base}/voice/config`, { credentials: "include" });
    if (!r.ok) return undefined;
    const j = (await r.json()) as Partial<HostedVoiceConfig>;
    return { stt: typeof j.stt === "string" ? j.stt : null, tts: typeof j.tts === "string" ? j.tts : null };
  } catch {
    return undefined;
  }
}

/** Records while the mic is held, sends the clip once on release; no live preview words. */
export class HostedStt implements SpeechToText {
  readonly kind = "hosted" as const;
  private rec?: MediaRecorder;
  private stream?: MediaStream;
  private dropped = false;

  constructor(
    private readonly base: string,
    private readonly authHeader: () => Record<string, string>,
    private readonly fetcher: typeof fetch = globalThis.fetch,
  ) {}

  start(events: SttEvents): void {
    this.dropped = false;
    const parts: Blob[] = [];
    navigator.mediaDevices
      .getUserMedia({ audio: true })
      .then((stream) => {
        this.stream = stream;
        const rec = new MediaRecorder(stream);
        this.rec = rec;
        rec.ondataavailable = (e) => e.data.size > 0 && parts.push(e.data);
        rec.onstop = () => {
          stream.getTracks().forEach((t) => t.stop());
          if (this.dropped || parts.length === 0) return events.onFinal("");
          const clip = new Blob(parts, { type: rec.mimeType || "audio/webm" });
          events.onPartial("…");
          this.fetcher(`${this.base}/voice/stt`, { method: "POST", headers: { "Content-Type": clip.type, ...this.authHeader() }, body: clip })
            .then(async (r) => {
              if (!r.ok) throw new Error(String(r.status));
              const j = (await r.json()) as { text?: string };
              events.onFinal(typeof j.text === "string" ? j.text : "");
            })
            .catch(() => {
              events.onError("network");
              events.onFinal("");
            });
        };
        rec.start();
      })
      .catch((e: { name?: string }) => {
        events.onError(e?.name === "NotAllowedError" ? "denied" : "no-mic");
        events.onFinal("");
      });
  }

  stop(): void {
    if (this.rec?.state === "recording") this.rec.stop();
  }

  abort(): void {
    this.dropped = true;
    this.stop();
    this.stream?.getTracks().forEach((t) => t.stop());
  }
}

/** Plays the server's audio for a reply; the server picks the buddy's voice from voiceKey. */
export class HostedTts implements TextToSpeech {
  readonly kind = "hosted" as const;
  private audio?: HTMLAudioElement;
  private generation = 0;
  private busy = false;

  constructor(
    private readonly base: string,
    private readonly authHeader: () => Record<string, string>,
    private readonly fetcher: typeof fetch = globalThis.fetch,
  ) {}

  speak(text: string, opts: SpeakOptions): void {
    const gen = ++this.generation;
    this.audio?.pause();
    this.busy = true;
    respectSilentMode();
    this.fetcher(`${this.base}/voice/tts`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...this.authHeader() },
      body: JSON.stringify({ text: text.slice(0, 600), voiceKey: opts.voiceKey }),
    })
      .then(async (r) => {
        if (!r.ok || gen !== this.generation) throw new Error("stale");
        const url = URL.createObjectURL(await r.blob());
        const audio = new Audio(url);
        this.audio = audio;
        audio.onended = () => {
          URL.revokeObjectURL(url);
          if (gen === this.generation) this.busy = false;
          opts.onEnd?.();
        };
        await audio.play();
      })
      .catch(() => {
        if (gen === this.generation) this.busy = false;
      });
  }

  cancel(): void {
    this.generation++;
    this.busy = false;
    this.audio?.pause();
  }

  speaking(): boolean {
    return this.busy;
  }
}
