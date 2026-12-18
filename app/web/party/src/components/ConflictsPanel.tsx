import { useEffect, useState } from "react";
import { PROTOCOL_VERSION, type BoardState, type ClientMessage, type ConflictCard as ConflictCardMsg } from "@buildparty/protocol";
import { ConflictCard, type ConflictPick } from "./ConflictCard";

/**
 * T-51b: the session's lane disagreements on the Board. One ConflictCard per
 * disagreement, newest first; picks go to the party server as
 * `conflict-pick`, Undo as `conflict-undo`. The viewer's own pick is kept
 * here (the server hides everyone's picks until the decision). The
 * countdown ticks once a second while a card is open.
 */
export function ConflictsPanel({
  board, me, conflicts, send,
}: { board: BoardState; me?: string; conflicts?: ConflictCardMsg[]; send: (m: ClientMessage) => void }) {
  const [mine, setMine] = useState<Record<string, ConflictPick | "either">>({});
  const [now, setNow] = useState(() => Date.now());
  const open = (conflicts ?? []).some((c) => !c.decided && c.stage !== "undone");
  useEffect(() => {
    if (!open) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [open]);
  if (!conflicts?.length) return null;
  const leaderId = board.party.mode === "leader" ? board.party.leaderId : undefined;
  return (
    <div className="conflicts">
      {[...conflicts].reverse().map((c) => (
        <ConflictCard
          key={c.id}
          card={c}
          me={me}
          leaderId={leaderId}
          hostId={board.party.hostId}
          myPick={mine[`${c.id}:${c.stage}`]}
          now={now}
          onPick={(cardId, pick) => {
            setMine((m) => ({ ...m, [`${cardId}:${c.stage}`]: pick }));
            send({ v: PROTOCOL_VERSION, type: "conflict-pick", cardId, pick });
          }}
          onUndo={(decisionId) => send({ v: PROTOCOL_VERSION, type: "conflict-undo", decisionId })}
        />
      ))}
    </div>
  );
}
