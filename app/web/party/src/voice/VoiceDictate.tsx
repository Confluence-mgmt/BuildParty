/**
 * T-50 call-outs by voice: a mic next to the call-out text box. What the
 * friend says fills the box (they can still edit it before sending). Hidden
 * when the browser can't recognise speech.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { pushToTalk } from "./pushToTalk";
import { recognitionCtor, WebSpeechStt } from "./webSpeech";
import "./voice.css";

export function VoiceDictate({ value, onText, label = "Say it instead" }: { value: string; onText: (text: string) => void; label?: string }) {
  const supported = !!recognitionCtor(globalThis);
  const stt = useMemo(() => (supported ? new WebSpeechStt(globalThis) : undefined), [supported]);
  const [listening, setListening] = useState(false);
  const before = useRef("");
  const valueRef = useRef(value);
  valueRef.current = value;
  useEffect(() => () => stt?.abort(), [stt]);
  const ptt = useMemo(
    () =>
      pushToTalk({
        start: () => {
          if (!stt) return;
          before.current = valueRef.current.trim();
          setListening(true);
          const fill = (t: string) => onText([before.current, t.trim()].filter(Boolean).join(" "));
          stt.start({
            onPartial: fill,
            onFinal: (t) => {
              if (t.trim()) fill(t);
              setListening(false);
            },
            onError: () => setListening(false),
          });
        },
        stop: () => stt?.stop(),
        isListening: () => listening,
      }),
    [stt, onText, listening],
  );
  if (!supported) return null;
  return (
    <button
      type="button"
      className={`mic voice-dictate${listening ? " mic-on" : ""}`}
      aria-pressed={listening}
      aria-label={listening ? "Mic on: release or tap to stop" : label}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture?.(e.pointerId);
        ptt.down();
      }}
      onPointerUp={() => ptt.up()}
      onPointerCancel={() => stt?.stop()}
      onContextMenu={(e) => e.preventDefault()}
      onClick={(e) => e.detail === 0 && ptt.toggle()}
    >
      <span aria-hidden="true">🎤</span> {listening ? "Listening…" : label}
    </button>
  );
}
