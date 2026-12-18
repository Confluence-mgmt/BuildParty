import { useId, useMemo, useState } from "react";
import type { BoardState } from "@buildparty/protocol";
import { qrPath } from "../lib/qr";
import { bestPitch, inviteText } from "../lib/share";
import { RoomCode } from "./ui";
import "./lobby/lobby.css";

async function copy(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * T-43 + UI-2: the invite card. The room code at 64 px for reading out over
 * voice chat (Jackbox), a QR code for a friend on the sofa (Kahoot), Copy link,
 * Discord-ready text with the game pitch, and the phone's own share menu.
 */
/** UI-2: the host's switch for the room code (absent on a friend's page). */
export interface RoomCodeControl {
  off: boolean;
  setOn: (on: boolean) => void;
}

export function ShareSheet({ url, board, code, control }: { url: string; board?: BoardState; code?: string; control?: RoomCodeControl }) {
  const id = useId();
  const [copied, setCopied] = useState<"link" | "text" | "failed">();
  const host = board?.members.find((m) => m.id === board.party.hostId)?.name;
  const pitch = bestPitch(board);
  const text = inviteText({ url, hostName: host, pitch });
  const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";
  const qr = useMemo(() => qrPath(url), [url]);

  const doCopy = async (what: "link" | "text") => setCopied((await copy(what === "link" ? url : text)) ? what : "failed");

  return (
    <section className="invite share-sheet" aria-labelledby={`${id}-h`} data-testid="share-sheet">
      <h2 id={`${id}-h`}>Invite friends</h2>
      <div className="invite-code-row">
        {code ? (
          <RoomCode code={code} hint="Room code" />
        ) : control?.off ? (
          <p className="room-code-wait hint" data-testid="room-code-off">
            Room code is off. Friends can still scan this or use the link.
          </p>
        ) : (
          <p className="room-code-wait hint">Friends can scan this, or use the link below.</p>
        )}
        <figure id={`${id}-qr`} className="qr" data-testid="invite-qr">
          <svg role="img" aria-label="QR code to join this party" viewBox={`0 0 ${qr.size} ${qr.size}`} shapeRendering="crispEdges">
            <rect width={qr.size} height={qr.size} fill="#fff" />
            <path d={qr.d} fill="#000" />
          </svg>
          <figcaption>Scan to join</figcaption>
        </figure>
      </div>
      {code && (
        <p className="hint code-how">
          Friends type <strong>{code}</strong> at {typeof window === "undefined" ? "" : window.location.host}/join
        </p>
      )}
      {control && (code || control.off) && (
        <button
          type="button"
          className="secondary code-toggle"
          data-testid="room-code-toggle"
          aria-pressed={!control.off}
          onClick={() => control.setOn(control.off)}
        >
          {control.off ? "Turn room code on" : "Turn room code off"}
        </button>
      )}
      <button type="button" className="copy-link" data-testid="copy-link" onClick={() => void doCopy("link")}>
        {copied === "link" ? "Link copied" : "Copy link"}
      </button>
      <label htmlFor={id}>Invite link</label>
      <input id={id} readOnly value={url} onFocus={(e) => e.currentTarget.select()} />
      <div className="row share-actions">
        <button type="button" className="secondary" onClick={() => void doCopy("text")}>
          {copied === "text" ? "Copied for Discord" : "Copy for Discord"}
        </button>
        {canShare && (
          <button
            type="button"
            className="secondary"
            onClick={() => void navigator.share({ title: "Join my BuildParty", text: text.replace(`\n${url}`, ""), url }).catch(() => undefined)}
          >
            Share…
          </button>
        )}
      </div>
      {copied === "failed" && <p className="hint">Copying is blocked here: press and hold the link to copy it.</p>}
      <details className="share-text">
        <summary>Message preview</summary>
        <pre aria-label="Invite message">{text}</pre>
      </details>
    </section>
  );
}
