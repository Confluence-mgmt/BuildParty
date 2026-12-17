/**
 * T-50 Deepgram adapters (one key for both): Nova-3 speech-to-text on a
 * finished push-to-talk clip, Aura-2 text-to-speech. REST, no SDK.
 * Prices (Dec 2026, pay as you go): Nova-3 $0.0048/min, Aura-2 $0.030 per
 * 1,000 characters; see docs/decisions/0050-voice.md.
 */
import { VoiceError, type Fetch, type Speech, type SpeechToText, type TextToSpeech, type Transcript } from "./types.ts";

const API = "https://api.deepgram.com/v1";

/** English Aura-2 voices, a mix of warm and bright; order is part of the per-buddy pick, append only. */
export const AURA_VOICES = [
  "aura-2-thalia-en",
  "aura-2-apollo-en",
  "aura-2-andromeda-en",
  "aura-2-arcas-en",
  "aura-2-luna-en",
  "aura-2-orion-en",
  "aura-2-helena-en",
  "aura-2-zeus-en",
] as const;

export class DeepgramStt implements SpeechToText {
  readonly name = "deepgram";
  constructor(
    private readonly key: string,
    private readonly fetcher: Fetch = fetch,
    private readonly model = "nova-3",
  ) {}

  async transcribe(audio: Uint8Array, mime: string, opts: { lang?: string } = {}): Promise<Transcript> {
    const q = new URLSearchParams({ model: this.model, smart_format: "true", punctuate: "true" });
    q.set("language", opts.lang?.split("-")[0] || "en");
    const r = await this.fetcher(`${API}/listen?${q}`, {
      method: "POST",
      headers: { Authorization: `Token ${this.key}`, "Content-Type": mime },
      body: audio as Uint8Array<ArrayBuffer>,
    });
    if (!r.ok) throw new VoiceError(`deepgram listen ${r.status}`, r.status === 429 ? 429 : 502);
    const j = (await r.json()) as {
      metadata?: { duration?: number };
      results?: { channels?: { alternatives?: { transcript?: string }[] }[] };
    };
    const text = j.results?.channels?.[0]?.alternatives?.[0]?.transcript ?? "";
    return { text: text.trim(), ...(typeof j.metadata?.duration === "number" ? { seconds: j.metadata.duration } : {}) };
  }
}

export class DeepgramTts implements TextToSpeech {
  readonly name = "deepgram";
  readonly voices = AURA_VOICES;
  constructor(
    private readonly key: string,
    private readonly fetcher: Fetch = fetch,
  ) {}

  async speak(text: string, voice: string): Promise<Speech> {
    const q = new URLSearchParams({ model: voice, encoding: "mp3" });
    const r = await this.fetcher(`${API}/speak?${q}`, {
      method: "POST",
      headers: { Authorization: `Token ${this.key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    });
    if (!r.ok) throw new VoiceError(`deepgram speak ${r.status}`, r.status === 429 ? 429 : 502);
    return { audio: new Uint8Array(await r.arrayBuffer()), mime: "audio/mpeg" };
  }
}
