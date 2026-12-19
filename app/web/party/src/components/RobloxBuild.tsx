import { useId } from "react";
import { PROTOCOL_VERSION, type BoardState, type ClientMessage, type Session } from "@buildparty/protocol";
import { playHref } from "./PlaytestPanel";
import { ROBLOX_OPEN_STEPS } from "../lib/roblox";

/**
 * T-38: a Roblox build's card: "Download .rbxl" once the place is built, the
 * 3-step guide to open it in Roblox Studio, and whether "Publish to Roblox"
 * is on (the host's Open Cloud key, T-37). No live world: Roblox games are
 * played in Studio or a published place.
 */
export function RobloxBuild({ session, board, me, send }: { session: Session; board?: BoardState; me?: string; send?: (m: ClientMessage) => void }) {
  const id = useId();
  const b = session.build;
  if (!b || b.engine !== "roblox") return null;
  const host = !!me && me === board?.party.hostId;
  const p = b.publish;
  const canPublish = host && !!send && !!p?.on && !!b.download && b.status !== "running" && b.status !== "queued";
  return (
    <section className="section roblox-build" aria-labelledby={id} data-testid="roblox-build">
      <h2 id={id}>Your Roblox game</h2>
      {b.download ? (
        <p>
          <a className="button" href={playHref(b.download.url)} download={b.download.file} data-testid="roblox-download">
            Download {b.download.file}
          </a>
        </p>
      ) : (
        <p className="hint">{b.status === "running" || b.status === "queued" ? "The .rbxl is on its way." : "The .rbxl isn't built yet."}</p>
      )}
      <h3>How to open it</h3>
      <ol className="roblox-steps">
        {ROBLOX_OPEN_STEPS.map((s) => (
          <li key={s}>{s}</li>
        ))}
      </ol>
      {canPublish && (
        <p>
          <button
            type="button"
            className="secondary"
            disabled={!!p?.busy}
            data-testid="roblox-publish-button"
            onClick={() => send!({ v: PROTOCOL_VERSION, type: "publish-roblox", confirm: true })}
          >
            {p?.busy ? "Publishing…" : "Publish to Roblox"}
          </button>
        </p>
      )}
      <p className="hint" data-testid="roblox-publish">
        {p?.reason ?? "Publishing to Roblox turns on once the host's Roblox key is added."}
        {p?.url && (
          <>
            {" "}
            <a href={p.url} target="_blank" rel="noreferrer" data-testid="roblox-place-link">
              Open the place on Roblox
            </a>
          </>
        )}
      </p>
      <p className="hint">Roblox games have no live shared world here yet.</p>
    </section>
  );
}
