/**
 * T-50 provider selection: hosted when the server has a key for it (quality),
 * else the browser's Web Speech API, else text only with a clear note.
 */
import type { HostedVoiceConfig } from "./hosted";
import { hasSynthesis, recognitionCtor } from "./webSpeech";
import type { SttChoice, TtsChoice } from "./types";

export interface VoiceEnv {
  /** SpeechRecognition or webkitSpeechRecognition exists. */
  recognition: boolean;
  /** speechSynthesis and SpeechSynthesisUtterance exist. */
  synthesis: boolean;
  /** getUserMedia and MediaRecorder exist (needed for hosted speech-to-text). */
  recorder: boolean;
  /** What the server can do with its keys; undefined = hosted voice off. */
  hosted?: HostedVoiceConfig;
}

export interface VoicePlan {
  stt: SttChoice;
  tts: TtsChoice;
  /** Shown to the friend when something falls back to text. */
  note?: string;
}

export const NO_MIC_NOTE = "Talking isn't available in this browser, so type instead. Chrome, Edge and Safari can do it.";
export const NO_SPEAKER_NOTE = "This browser can't read replies aloud; they still show here.";

export function planVoice(env: VoiceEnv): VoicePlan {
  const stt: SttChoice = env.hosted?.stt && env.recorder ? "hosted" : env.recognition ? "browser" : "none";
  const tts: TtsChoice = env.hosted?.tts ? "hosted" : env.synthesis ? "browser" : "none";
  const note = stt === "none" ? NO_MIC_NOTE : tts === "none" ? NO_SPEAKER_NOTE : undefined;
  return { stt, tts, ...(note ? { note } : {}) };
}

export function detectVoiceEnv(win: unknown = globalThis, hosted?: HostedVoiceConfig): VoiceEnv {
  const w = win as { navigator?: { mediaDevices?: { getUserMedia?: unknown } }; MediaRecorder?: unknown };
  return {
    recognition: !!recognitionCtor(win),
    synthesis: hasSynthesis(win),
    recorder: typeof w.navigator?.mediaDevices?.getUserMedia === "function" && typeof w.MediaRecorder === "function",
    ...(hosted ? { hosted } : {}),
  };
}
