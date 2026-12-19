import { useEffect, useId, useRef, useState } from "react";
import type { CalloutChip } from "@buildparty/protocol";
import { calloutRequest, CHIPS, thingName, type GameCallout } from "../lib/callout";
import { VoiceDictate } from "../voice/VoiceDictate";
import type { CalloutsApi } from "../net/callouts";
import { Sheet } from "./ui";
import "./play/play.css";

/**
 * T-21: "that's not how I imagined it". The game's screenshot with a marker
 * where the friend pointed, quick chips and a text box. Sending posts a
 * call-out; the friend's buddy then asks to confirm in chat.
 */
export function CalloutSheet({ callout, api, onClose, onSent }: { callout: GameCallout; api: CalloutsApi; onClose: () => void; onSent?: () => void }) {
  const id = useId();
  const [text, setText] = useState("");
  const [chips, setChips] = useState<CalloutChip[]>([]);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string>();
  const box = useRef<HTMLTextAreaElement>(null);
  const thing = thingName(callout);

  // The Sheet moves focus to its panel (and handles Escape); the words box takes it right after.
  useEffect(() => {
    const t = setTimeout(() => box.current?.focus(), 0);
    return () => clearTimeout(t);
  }, []);

  const toggle = (c: CalloutChip) => setChips((cur) => (cur.includes(c) ? cur.filter((x) => x !== c) : [...cur, c]));
  const canSend = (text.trim().length > 0 || chips.length > 0) && !sending;

  async function send() {
    if (!canSend) return;
    setSending(true);
    setError(undefined);
    try {
      await api.send(calloutRequest(callout, text, chips));
      onSent?.();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setSending(false);
    }
  }

  return (
    <Sheet open title={`What's wrong with the ${thing}?`} onClose={onClose} testId="callout-sheet">
      <div className="callout-body">
        {callout.screenshot ? (
          <figure className="callout-shot">
            <img src={callout.screenshot} alt={`The game where you pointed at the ${thing}`} />
            {callout.marker && (
              <span
                className="callout-marker"
                data-testid="callout-marker"
                aria-hidden="true"
                style={{
                  left: `${callout.marker.x * 100}%`,
                  top: `${callout.marker.y * 100}%`,
                }}
              />
            )}
          </figure>
        ) : (
          <p className="callout-noshot">No screenshot from the game.</p>
        )}
        <div className="callout-chips" role="group" aria-label="Quick picks">
          {CHIPS.map((c) => (
            <button key={c.id} type="button" className="chip" data-testid={`callout-chip-${c.id}`} aria-pressed={chips.includes(c.id)} onClick={() => toggle(c.id)}>
              {c.label}
            </button>
          ))}
        </div>
        <label htmlFor={`${id}-text`}>Say it your way</label>
        <textarea
          id={`${id}-text`}
          ref={box}
          rows={3}
          maxLength={4000}
          value={text}
          placeholder={`e.g. the ${thing} should be slower`}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void send();
            }
          }}
        />
        <VoiceDictate value={text} onText={setText} />
        {error && (
          <p className="notice notice-warn" role="alert">
            {error}
          </p>
        )}
        <div className="row callout-actions">
          <button type="button" data-testid="callout-send" disabled={!canSend} onClick={() => void send()}>
            {sending ? "Sending…" : "Send call-out"}
          </button>
          <button type="button" className="secondary" onClick={onClose}>
            Cancel
          </button>
        </div>
      </div>
    </Sheet>
  );
}
