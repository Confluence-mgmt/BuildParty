/**
 * T-50: one VoiceController per chat, wired to the chat log. New buddy
 * entries (not the history that was there on mount) are read aloud.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import type { ClientMessage } from "@buildparty/protocol";
import type { ChatEntry } from "../lib/partyState";
import { partyServerUrl } from "../net/config";
import { VoiceController, type VoiceState } from "./controller";
import { HostedStt, HostedTts, loadHostedConfig, type HostedVoiceConfig } from "./hosted";
import { detectVoiceEnv, planVoice, type VoicePlan } from "./select";
import type { SpeechToText, TextToSpeech } from "./types";
import { WebSpeechStt, WebSpeechTts } from "./webSpeech";

const hostedOn = () => (import.meta.env.VITE_VOICE_HOSTED as string | undefined) === "1";

export function makeProviders(plan: VoicePlan, win: unknown = globalThis): { stt?: SpeechToText; tts?: TextToSpeech } {
  const base = plan.stt === "hosted" || plan.tts === "hosted" ? partyServerUrl() : "";
  const auth = () => ({}) as Record<string, string>;
  return {
    stt: plan.stt === "hosted" ? new HostedStt(base, auth) : plan.stt === "browser" ? new WebSpeechStt(win) : undefined,
    tts: plan.tts === "hosted" ? new HostedTts(base, auth) : plan.tts === "browser" ? new WebSpeechTts(win) : undefined,
  };
}

export function useVoice({
  chat,
  send,
  buddyName,
}: {
  chat: ChatEntry[];
  send: (msg: ClientMessage) => void;
  buddyName: string;
}): { state: VoiceState; plan: VoicePlan; controller: VoiceController } {
  const [hosted, setHosted] = useState<HostedVoiceConfig | undefined>();
  const plan = useMemo(() => planVoice(detectVoiceEnv(globalThis, hosted)), [hosted]);
  const sendRef = useRef(send);
  sendRef.current = send;
  const controller = useMemo(() => {
    const p = makeProviders(plan);
    return new VoiceController({ ...p, send: (m) => sendRef.current(m), storage: safeStorage() });
  }, [plan]);
  const [state, setState] = useState<VoiceState>(controller.get());
  useEffect(() => {
    setState(controller.get());
    const off = controller.subscribe(setState);
    return () => {
      off();
      controller.dispose();
    };
  }, [controller]);

  useEffect(() => {
    let live = true;
    void loadHostedConfig(partyServerUrl(), hostedOn()).then((c) => live && c && (c.stt || c.tts) && setHosted(c));
    return () => {
      live = false;
    };
  }, []);

  // Read aloud only what arrives after the chat opened.
  const seen = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (seen.current === undefined) {
      seen.current = chat.length;
      return;
    }
    const fresh = chat.slice(seen.current);
    seen.current = chat.length;
    for (const m of fresh) if (m.from === "buddy") controller.buddySaid(m.text, m.buddyName ?? buddyName);
  }, [chat, controller, buddyName]);

  return { state, plan, controller };
}

function safeStorage(): Pick<Storage, "getItem" | "setItem"> | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}
