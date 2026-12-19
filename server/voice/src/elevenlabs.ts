/**
 * T-50 ElevenLabs text-to-speech (Flash v2.5, ~75 ms). REST, no SDK.
 * Price (Dec 2026, API pay as you go): $0.04 per 1,000 characters for Flash.
 * Commercial use needs a paid plan: check the terms before turning it on
 * (docs/decisions/0050-voice.md).
 */
import { VoiceError, type Fetch, type Speech, type TextToSpeech } from "./types.ts";

const API = "https://api.elevenlabs.io/v1";

/**
 * Premade voice ids from the ElevenLabs voice library (Rachel, Adam, Bella,
 * Antoni, Elli, Josh, Arnold, Domi). Order is part of the per-buddy pick:
 * append only. Override with ELEVENLABS_VOICES (comma separated ids).
 */
export const ELEVEN_VOICES = [
  "21m00Tcm4TlvDq8ikWAM",
  "pNInz6obpgDQGcFmaJgB",
  "EXAVITQu4vr4xnSDxMaL",
  "ErXwobaYiN019PkySvjV",
  "MF3mGyEYCl7XYWbV9V6O",
  "TxGEqnHWrfWFTfGW9XjX",
  "VR6AewLTigWG4xSOukaG",
  "AZnzlk1XvdvUeBnXmlld",
] as const;

export class ElevenLabsTts implements TextToSpeech {
  readonly name = "elevenlabs";
  constructor(
    private readonly key: string,
    private readonly fetcher: Fetch = fetch,
    readonly voices: readonly string[] = ELEVEN_VOICES,
    private readonly model = "eleven_flash_v2_5",
  ) {}

  async speak(text: string, voice: string): Promise<Speech> {
    const r = await this.fetcher(`${API}/text-to-speech/${encodeURIComponent(voice)}?output_format=mp3_44100_128`, {
      method: "POST",
      headers: { "xi-api-key": this.key, "Content-Type": "application/json", Accept: "audio/mpeg" },
      body: JSON.stringify({ text, model_id: this.model }),
    });
    if (!r.ok) throw new VoiceError(`elevenlabs ${r.status}`, r.status === 429 ? 429 : 502);
    return { audio: new Uint8Array(await r.arrayBuffer()), mime: "audio/mpeg" };
  }
}
