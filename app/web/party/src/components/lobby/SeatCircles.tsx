import { useId } from "react";
import "./lobby.css";
import type { BoardState } from "@buildparty/protocol";
import { initial, seatStyle } from "../ui";
import { seatIndexOf } from "../../lib/partyState";

export const MAX_SEATS = 6;

/**
 * UI-2: seats 1 to 6 as circles. A friend's seat is filled in their colour
 * (their initial, name under it); an open seat is a dashed "Invite" slot that
 * copies or shares the invite (Discord-style "invite more" prompt).
 */
export function SeatCircles({ board, me, onInvite }: { board: BoardState; me?: string; onInvite?: () => void }) {
  const id = useId();
  const open = Math.max(0, MAX_SEATS - board.members.length);
  return (
    <section aria-labelledby={id} className="seat-circles" data-testid="seat-circles">
      <h2 id={id}>Members</h2>
      <p className="seat-count">
        {board.members.length} of {MAX_SEATS} seats
      </p>
      <div className="seat-grid">
        <ul role="list">
          {board.members.map((m) => {
            const tags = [m.role === "host" ? "host" : undefined, board.party.leaderId === m.id && board.party.mode === "leader" ? "leader" : undefined, m.id === me ? "you" : undefined].filter(Boolean);
            return (
              <li key={m.id} aria-labelledby={`${id}-${m.id}`} className={`seat-circle filled${m.connected ? "" : " away"}`} style={seatStyle(seatIndexOf(board, m.id))} data-testid="seat-filled">
                <span className="circle" aria-hidden="true">
                  {initial(m.name)}
                  {m.role === "host" && <span className="crown">host</span>}
                </span>
                <span className="seat-label" id={`${id}-${m.id}`}>
                  {m.name}
                  {tags.length > 0 && <span className="visually-hidden"> ({tags.join(", ")})</span>}
                </span>
                <span className="visually-hidden">
                  with {m.buddy.name}
                  {m.connected ? "" : ", offline"}
                </span>
              </li>
            );
          })}
        </ul>
        {/* Open seats are invite buttons, not members: outside the list. */}
        {Array.from({ length: open }, (_, i) => (
          <div key={`open-${i}`} className="seat-circle open" data-testid="seat-open">
            {onInvite ? (
              <button type="button" className="circle" aria-label={`Invite a friend to seat ${board.members.length + i + 1}`} onClick={onInvite}>
                +
              </button>
            ) : (
              <span className="circle" aria-hidden="true">
                +
              </span>
            )}
            <span className="seat-label" aria-hidden="true">
              Invite
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}
