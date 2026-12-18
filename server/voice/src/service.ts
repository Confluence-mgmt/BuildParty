/**
 * T-50 VoiceService: picks the hosted adapters from the environment and puts
 * the limits in one place. With no key it reports `{ stt: null, tts: null }`
 * and the client stays on the browser's Web Speech API.
 *
 * Environment:
 *   DEEPGRAM_API_KEY     turns on Deepgram speech-to-text and text-to-speech
 *   ELEVENLABS_API_KEY   turns on ElevenLabs text-to-speech (preferred for voices)
 *   ELEVENLABS_VOICES    optional comma separated voice ids
 *   BP_VOICE_TTS         deepgram | elevenlabs: which TTS wins when both keys exist
 *   BP_VOICE=browser     forces hosted voice off even with keys
 *
 * Mounting (deferred to the "go hosted" session, see docs/features/voice.md):
 *   GET /voice/config -> config(); POST /voice/stt -> transcribe(); POST /voice/tts -> speak()
 * each behind the member token and the T-41 limiter.
 */
import { DeepgramStt, DeepgramTts } from "./deepgram.ts";
import { ELEVEN_VOICES, ElevenLabsTts } from "./elevenlabs.ts";
import { VoiceError, type Fetch, type Speech, type SpeechToText, type TextToSpeech, type Transcript } from "./types.ts";
import { voiceFor } from "./voices.ts";

/** One reply read aloud: longer replies are cut (cost cap; the text still shows in chat). */
export const MAX_TTS_CHARS = 600;
/** One push-to-talk clip: about a minute of Opus audio. */
export const MAX_STT_BYTES = 2 * 1024 * 1024;
const AUDIO_TYPES = /^audio\/(webm|ogg|mp4|mpeg|wav|x-wav|aac|flac)(;.*)?$/i;

export interface VoiceConfig {
  stt: string | null;
  tts: string | null;
}

export class VoiceService {
  constructor(
    readonly stt?: SpeechToText,
    readonly tts?: TextToSpeech,
  ) {}

  static fromEnv(env: NodeJS.ProcessEnv = process.env, fetcher: Fetch = fetch): VoiceService {
    if ((env.BP_VOICE ?? "").toLowerCase() === "browser") return new VoiceService();
    const dg = env.DEEPGRAM_API_KEY?.trim();
    const el = env.ELEVENLABS_API_KEY?.trim();
    const voices = env.ELEVENLABS_VOICES?.split(",").map((v) => v.trim()).filter(Boolean);
    const eleven = el ? new ElevenLabsTts(el, fetcher, voices?.length ? voices : ELEVEN_VOICES) : undefined;
    const dgTts = dg ? new DeepgramTts(dg, fetcher) : undefined;
    const prefer = (env.BP_VOICE_TTS ?? "").toLowerCase();
    const tts = prefer === "deepgram" ? (dgTts ?? eleven) : (eleven ?? dgTts);
    return new VoiceService(dg ? new DeepgramStt(dg, fetcher) : undefined, tts);
  }

  config(): VoiceConfig {
    return { stt: this.stt?.name ?? null, tts: this.tts?.name ?? null };
  }

  async transcribe(audio: Uint8Array, mime: string, lang?: string): Promise<Transcript> {
    if (!this.stt) throw new VoiceError("hosted speech-to-text is off", 404);
    if (audio.byteLength === 0) return { text: "" };
    if (audio.byteLength > MAX_STT_BYTES) throw new VoiceError("clip too long", 413);
    if (!AUDIO_TYPES.test(mime)) throw new VoiceError("not audio", 415);
    const t = await this.stt.transcribe(audio, mime, lang ? { lang } : {});
    return { ...t, text: t.text.slice(0, 4000) };
  }

  /** Reads `text` in the buddy's own voice (stable per buddy key). */
  async speak(text: string, buddyKey: string): Promise<Speech & { voice: string; chars: number }> {
    if (!this.tts) throw new VoiceError("hosted text-to-speech is off", 404);
    const clean = text.replace(/[*_`#>]+/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_TTS_CHARS);
    if (!clean) throw new VoiceError("nothing to say", 400);
    const voice = voiceFor(this.tts.voices, buddyKey);
    const out = await this.tts.speak(clean, voice);
    return { ...out, voice, chars: clean.length };
  }
}
