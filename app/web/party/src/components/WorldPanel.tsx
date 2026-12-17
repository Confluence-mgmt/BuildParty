import { useId } from "react";
import { PROTOCOL_VERSION, type ClientMessage, type PartyGame } from "@buildparty/protocol";
import { worldLink } from "../lib/world";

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
  const running = game?.status === "running";
  const starting = game?.status === "starting";
  return (
    <section aria-labelledby={id} className="section game-world">
      <h2 id={id}>Game world</h2>
      <p className="world-status" aria-live="polite">
        {game ? STATUS_TEXT[game.status] : "No world yet."}
        {game && game.players > 0 && ` ${game.players} playing.`}
        {game?.status === "crashed" && game.error && <span className="world-error"> {game.error}</span>}
      </p>
      {running && game ? (
        <a className="button" href={worldLink(game, window.location, who)} target="_blank" rel="noopener">
          Join world
        </a>
      ) : (
        <button type="button" disabled={starting} onClick={() => send({ v: PROTOCOL_VERSION, type: "join-world" })}>
          {starting ? "Starting world…" : "Join world"}
        </button>
      )}
    </section>
  );
}
