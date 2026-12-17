import { useId, useState } from "react";
import { DIRECTOR, PROTOCOL_VERSION, type BoardState, type ClientMessage } from "@buildparty/protocol";
import { memberName, score } from "../lib/board";

const v = PROTOCOL_VERSION;
const LATE_PHASES = new Set(["realize", "implement", "play"]);

/** What a friend with no lane needs to jump in: the game, who has what, open lanes. Undefined when it does not apply. */
export function catchUpFor(board: BoardState, me: string | undefined) {
  if (!me || me === board.party.hostId || !LATE_PHASES.has(board.party.phase)) return undefined;
  if (board.lanes.some((l) => l.ownerId === me)) return undefined;
  const pitches = board.cards.filter((c) => c.kind === "merged" || c.kind === "pitch");
  const merged = pitches.filter((c) => c.kind === "merged");
  const game = [...(merged.length ? merged : pitches)].sort((a, b) => score(b) - score(a))[0];
  const owned = board.lanes.filter((l) => l.ownerId && l.ownerId !== DIRECTOR);
  const open = board.lanes.filter((l) => !l.ownerId || l.ownerId === DIRECTOR);
  const building = board.tasks.filter((t) => t.status === "doing" || t.status === "review").map((t) => t.title);
  return { game, owned, open, building };
}

/**
 * T-32b: a friend who joins mid-session (or has no lane yet) sees the
 * catch-up their buddy gave in chat, with one-tap ways in: claim an open
 * lane, or be the playtester.
 */
export function CatchUpCard({ board, me, send, onChat }: { board: BoardState; me?: string; send: (m: ClientMessage) => void; onChat?: () => void }) {
  const id = useId();
  const [closed, setClosed] = useState(false);
  const c = catchUpFor(board, me);
  if (!c || closed) return null;
  return (
    <section aria-labelledby={id} className="section catch-up">
      <div className="catch-up-head">
        <h2 id={id}>Jump in</h2>
        <button type="button" className="link" aria-label="Hide the catch-up" onClick={() => setClosed(true)}>
          ×
        </button>
      </div>
      {c.game && (
        <p>
          We're making <strong>{c.game.title}</strong>: {c.game.oneLine}
        </p>
      )}
      {c.owned.length > 0 && <p className="hint">{c.owned.map((l) => `${memberName(board, l.ownerId)} has ${l.name}`).join(" · ")}</p>}
      {c.building.length > 0 && <p className="hint">Being built now: {c.building.slice(0, 3).join(", ")}</p>}
      <div className="catch-up-actions">
        {c.open.map((l) => (
          <button key={l.id} type="button" onClick={() => send({ v, type: "claim-lane", laneId: l.id })}>
            Take {l.name}
          </button>
        ))}
        <button
          type="button"
          className="secondary"
          onClick={() => {
            send({ v, type: "chat-to-buddy", text: "I'll be the playtester" });
            onChat?.();
          }}
        >
          Be the playtester
        </button>
      </div>
    </section>
  );
}
