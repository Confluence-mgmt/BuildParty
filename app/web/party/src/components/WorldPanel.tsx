import { useId, useRef, useState } from "react";
import { PROTOCOL_VERSION, type ClientMessage, type PartyGame } from "@buildparty/protocol";
import { openWorld, sameWorldLink, worldLink } from "../lib/world";

type Send = (msg: ClientMessage) => void;

const STATUS_TEXT: Record<PartyGame["status"], string> = {
  starting: "The world is starting…",
  running: "The world is up.",
  stopped: "The world is asleep.",
  crashed: "The world crashed.",
};

/**
 * T-22: the party's live game world. "Join world" starts it (join-world) and,
 * once it runs, opens the game's web build pointed at the party's server.
 */
export function WorldPanel({ game, send, who }: { game?: PartyGame; send: Send; who?: { id: string; name?: string } }) {
  const id = useId();
  // T-21: "Play here" runs the world inside the party page, so a call-out opens the sheet right over it.
  const [here, setHere] = useState(false);
  const running = game?.status === "running";
  const starting = game?.status === "starting";
  // T-24e: the link keeps its first ticket while only the ticket changes (two-minute tickets
  // renew every minute), so an open "Play here" frame is not reloaded; the game fetches its own fresh one.
  const link = useRef("");
  const next = game && running ? worldLink(game, window.location, who) : "";
  if (!next || !link.current || !sameWorldLink(link.current, next)) link.current = next;
  return (
    <section aria-labelledby={id} className="section game-world">
      <h2 id={id}>Game world</h2>
      <p className="world-status" aria-live="polite">
        {game ? STATUS_TEXT[game.status] : "No world yet."}
        {game && game.players > 0 && ` ${game.players} playing.`}
        {game?.status === "crashed" && game.error && <span className="world-error"> {game.error}</span>}
      </p>
      {running && game ? (
        <div className="row">
          <a
            className="button"
            // T-26d: the current link (fresh ticket): a tab opened without the script (middle-click, a
            // blocked popup) has no opener to ask for fresh tickets, so it must start with a live one.
            href={next}
            target="_blank"
            rel="noopener"
            onClick={(e) => {
              // T-26d: opened by script so its call-outs (from a sandboxed, opaque-origin page) can be told apart.
              if (openWorld(e.currentTarget.href)) e.preventDefault();
            }}
          >
            Join world
          </a>
          <button type="button" className="secondary" onClick={() => setHere(true)}>
            Play here
          </button>
        </div>
      ) : (
        <button type="button" disabled={starting} onClick={() => send({ v: PROTOCOL_VERSION, type: "join-world" })}>
          {starting ? "Starting world…" : "Join world"}
        </button>
      )}
      {running && game && <p className="world-hint">Something off? Press C or long-press, then tap it.</p>}
      {here && running && game && (
        <div className="world-frame" role="dialog" aria-label="Game world">
          {/* T-26d: sandboxed like the build's own CSP: scripts, no same origin (no app storage or cookies). */}
          <iframe src={link.current} title="Game world" allow="fullscreen; gamepad" sandbox="allow-scripts allow-pointer-lock" />
          <button type="button" className="secondary world-close" onClick={() => setHere(false)}>
            Close
          </button>
        </div>
      )}
    </section>
  );
}
