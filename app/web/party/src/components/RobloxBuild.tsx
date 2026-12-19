import { useId } from "react";
import type { Session } from "@buildparty/protocol";
import { playHref } from "./PlaytestPanel";
import { ROBLOX_OPEN_STEPS } from "../lib/roblox";

/**
 * T-38: a Roblox build's card: "Download .rbxl" once the place is built, the
 * 3-step guide to open it in Roblox Studio, and whether "Publish to Roblox"
 * is on (the host's Open Cloud key, T-37). No live world: Roblox games are
 * played in Studio or a published place.
 */
export function RobloxBuild({ session }: { session: Session }) {
  const id = useId();
  const b = session.build;
  if (!b || b.engine !== "roblox") return null;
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
      <p className="hint" data-testid="roblox-publish">
        {b.publish?.on ? "Publish to Roblox is on for this party." : (b.publish?.reason ?? "Publishing to Roblox turns on once the host's Roblox key is added.")}
      </p>
      <p className="hint">Roblox games have no live shared world here yet.</p>
    </section>
  );
}
