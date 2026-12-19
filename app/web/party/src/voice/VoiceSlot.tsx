/**
 * T-50: the buddy dock's voice slot. One component, so the UI tasks can
 * restyle or move it without touching the voice logic: the mic (hold to talk,
 * tap to toggle), the buddy-voice mute, the mic-on indicator with the live
 * transcript, and the fallback note when the browser can't do voice.
 */
import { useMemo, useState } from "react";
import type { ClientMessage } from "@buildparty/protocol";
import type { ChatEntry } from "../lib/partyState";
import { ERROR_TEXT } from "./controller";
import { pushToTalk } from "./pushToTalk";
import { useVoice } from "./useVoice";
import "./voice.css";

export function VoiceSlot({ buddyName, chat, send }: { buddyName: string; chat: ChatEntry[]; send: (msg: ClientMessage) => void }) {
  const { state, plan, controller } = useVoice({ chat, send, buddyName });
  const [showNote, setShowNote] = useState(false);
  const canTalk = plan.stt !== "none";
  const ptt = useMemo(
    () =>
      pushToTalk({
        start: () => controller.startListening(),
        stop: () => controller.stopListening(),
        isListening: () => controller.get().listening,
      }),
    [controller],
  );
  const note = !canTalk && showNote ? plan.note : state.error ? ERROR_TEXT[state.error] : undefined;

  return (
    <div className="voice-slot" data-voice-stt={plan.stt} data-voice-tts={plan.tts}>
      <button
        type="button"
        className={`mic${state.listening ? " mic-on" : ""}`}
        aria-pressed={state.listening}
        aria-label={!canTalk ? "Talk to your buddy (not available in this browser)" : state.listening ? "Mic on: release or tap to send" : `Hold to talk to ${buddyName}`}
        title={canTalk ? "Hold to talk, or tap to start and tap again to send" : plan.note}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          if (!canTalk) return setShowNote((s) => !s);
          e.currentTarget.setPointerCapture?.(e.pointerId);
          ptt.down();
        }}
        onPointerUp={() => canTalk && ptt.up()}
        onPointerCancel={() => controller.cancelListening()}
        onContextMenu={(e) => e.preventDefault()}
        onClick={(e) => {
          // Keyboard and screen readers click with no pointer: toggle.
          if (e.detail === 0) {
            if (!canTalk) return setShowNote((s) => !s);
            ptt.toggle();
          }
        }}
      >
        <span aria-hidden="true">🎤</span>
      </button>
      {plan.tts !== "none" && (
        <button
          type="button"
          className="voice-mute"
          aria-pressed={state.muted}
          aria-label={state.muted ? `Read ${buddyName}'s replies aloud` : `Mute ${buddyName}'s voice`}
          title={state.muted ? "Buddy voice is off" : "Buddy voice is on"}
          onClick={() => controller.setMuted(!state.muted)}
        >
          <span aria-hidden="true">{state.muted ? "🔇" : state.speaking ? "🔊" : "🔈"}</span>
        </button>
      )}
      {state.listening && (
        <p className="voice-live" role="status" aria-live="polite">
          <span className="voice-dot" aria-hidden="true" />
          <span className="voice-live-label">Mic on</span>
          <span className="voice-preview">{state.preview || "Listening…"}</span>
        </p>
      )}
      {!state.listening && note && (
        <p className="voice-note" role="note">
          {note}
        </p>
      )}
    </div>
  );
}
