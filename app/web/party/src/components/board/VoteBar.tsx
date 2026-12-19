import { PROTOCOL_VERSION, type BoardState, type ClientMessage } from "@buildparty/protocol";
import { VoteSession } from "../ui";
import { canSteer } from "../../lib/board";
import { openSession, useNow, voters } from "../../lib/votes";

const v = PROTOCOL_VERSION;
type Send = (msg: ClientMessage) => void;

/**
 * UI-3: "Pick your 3 · 01:30 · 3 of 4 done · I'm done" across the top of the
 * Board while a vote runs, plus the host's Reveal; after the reveal, one line
 * on how it ended and who won.
 */
export function VoteBar({ board, me, send }: { board: BoardState; me?: string; send: Send }) {
  const now = useNow();
  const vs = board.vote;
  if (!vs) return null;
  const open = openSession(board);
  if (!open) {
    const r = vs.result;
    const title = (id: string) => board.cards.find((c) => c.id === id)?.title ?? id;
    const how = vs.endedBy === "timer" ? "Time's up" : vs.endedBy === "host" ? "Revealed by the host" : "Everyone's done";
    const what =
      r?.kind === "winner"
        ? `${title(r.cardIds[0] ?? "")} wins!`
        : r?.kind === "runoff"
          ? `A tie between ${r.cardIds.map(title).join(" and ")}: runoff!`
          : r?.kind === "no-votes"
            ? "Nobody picked, so the first card goes ahead."
            : "Counting the picks…";
    return (
      <p className="vote-result" role="status" data-testid="vote-result">
        <span className="vote-result-how">{how}.</span> {what}
      </p>
    );
  }
  const mineDone = !!me && open.done.includes(me);
  const locked = !!me && (open.locked ?? []).includes(me);
  return (
    <div className="vote-bar" data-testid="vote-bar">
      <VoteSession
        pick={open.perPerson}
        secondsLeft={(open.endsAt - now) / 1000}
        done={open.done.length}
        total={voters(board)}
        mineDone={locked}
        onDone={me && !locked ? () => send({ v, type: "vote-done" }) : undefined}
      />
      <p className="vote-bar-hint">
        {locked ? "Your picks are in. They show when everyone's done." : mineDone ? "Picked. Change it, or tap I'm done." : "Tap a card to pick it. Picks stay hidden until the reveal."}
      </p>
      {canSteer(board, me) && (
        <button type="button" className="secondary vote-reveal" data-testid="vote-reveal" onClick={() => send({ v, type: "vote-reveal" })}>
          Reveal now
        </button>
      )}
    </div>
  );
}
