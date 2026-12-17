import { useId, useMemo, useState } from "react";
import type { BoardState } from "@buildparty/protocol";
import { qrPath } from "../lib/qr";
import { bestPitch, inviteText } from "../lib/share";

async function copy(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * T-43: the invite share sheet: the link with Copy, Discord-ready text with
 * the game pitch, the phone's own share menu when it has one, and a QR code
 * for a friend sitting next to you.
 */
export function ShareSheet({ url, board }: { url: string; board?: BoardState }) {
  const id = useId();
  const [copied, setCopied] = useState<"link" | "text" | "failed">();
  const [qrOpen, setQrOpen] = useState(false);
  const host = board?.members.find((m) => m.id === board.party.hostId)?.name;
  const pitch = bestPitch(board);
  const text = inviteText({ url, hostName: host, pitch });
  const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";
  const qr = useMemo(() => (qrOpen ? qrPath(url) : undefined), [qrOpen, url]);

  const doCopy = async (what: "link" | "text") => setCopied((await copy(what === "link" ? url : text)) ? what : "failed");

  return (
    <section className="invite share-sheet" aria-labelledby={`${id}-h`}>
      <h2 id={`${id}-h`}>Invite friends</h2>
      <label htmlFor={id}>Invite link</label>
      <div className="row">
        <input id={id} readOnly value={url} onFocus={(e) => e.currentTarget.select()} />
        <button type="button" className="secondary" onClick={() => void doCopy("link")}>
          {copied === "link" ? "Copied" : "Copy"}
        </button>
      </div>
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
        <button type="button" className="secondary" aria-expanded={qrOpen} aria-controls={`${id}-qr`} onClick={() => setQrOpen((o) => !o)}>
          {qrOpen ? "Hide QR code" : "QR code"}
        </button>
      </div>
      {copied === "failed" && <p className="hint">Copying is blocked here: press and hold the link to copy it.</p>}
      <details className="share-text">
        <summary>Message preview</summary>
        <pre aria-label="Invite message">{text}</pre>
      </details>
      {qr && (
        <figure id={`${id}-qr`} className="qr">
          <svg role="img" aria-label="QR code for the invite link" viewBox={`0 0 ${qr.size} ${qr.size}`} shapeRendering="crispEdges">
            <rect width={qr.size} height={qr.size} fill="#fff" />
            <path d={qr.d} fill="#000" />
          </svg>
          <figcaption>Scan with a phone camera to join.</figcaption>
        </figure>
      )}
    </section>
  );
}
