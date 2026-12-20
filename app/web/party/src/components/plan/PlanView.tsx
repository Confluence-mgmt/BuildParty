import { useEffect, useId, useState } from "react";
import { PROTOCOL_VERSION, type BoardState, type ClientMessage, type Session } from "@buildparty/protocol";
import { memberName } from "../../lib/board";
import { seatIndexOf } from "../../lib/seatColour";
import type { BudgetApi, BudgetMeterView } from "../../lib/budget";
import { planUsageNote } from "../../lib/usage";
import { PrimaryAction, ReadyCheck, seatStyle, initial } from "../ui";
import { laneViews, planEta } from "./lanes";
import "./plan.css";

const v = PROTOCOL_VERSION;
type Send = (msg: ClientMessage) => void;

/** Who may lock the plan in (same rule as packages/board readyCheck). */
function lockers(board: BoardState): string[] {
  const { mode, hostId, leaderId } = board.party;
  return mode === "leader" && leaderId && leaderId !== hostId ? [leaderId, hostId] : [hostId];
}

/**
 * UI-4 plan view (spec 4.6): the plan as 3 to 6 lane cards with an ETA, the
 * ready-check row, "I'm in" for everyone, Lock it in for the host (or the
 * leader), and Send back with a note. T-48's usage note for the host, never
 * money. Lock it in runs the existing approval path on the server.
 */
export function PlanView({ board, me, session, send, usage }: { board: BoardState; me?: string; session: Session; send: Send; usage?: BudgetApi }) {
  const id = useId();
  const [reason, setReason] = useState("");
  const [rejecting, setRejecting] = useState(false);
  const [meter, setMeter] = useState<BudgetMeterView>();
  const plan = session.plan;
  const isHost = !!me && me === board.party.hostId;
  const open = !!plan && (session.stage === "approval" || session.stage === "revising");
  useEffect(() => {
    if (!usage || !isHost || !open) return;
    let live = true;
    usage.get().then(
      (m) => live && setMeter(m),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [usage, isHost, open]);
  if (!plan || !open) return null;

  // The plan waiting now: each lane's todo tasks (a revision's retired tasks and older sprints' done ones stay out).
  const planBoard: BoardState = { ...board, tasks: board.tasks.filter((t) => t.status === "todo") };
  const lanes = laneViews(planBoard);
  const todo = planBoard.tasks.length;
  const eta = planEta(lanes);
  const note = isHost ? planUsageNote(meter, todo) : undefined;
  const ready = new Set(board.party.ready ?? []);
  const iAmIn = !!me && ready.has(me);
  const canLock = !!me && lockers(board).includes(me);
  const waiting = board.members.filter((m) => m.connected && !ready.has(m.id) && m.id !== me);
  const anyTime = board.party.mode !== "everyone";
  const lockOff = !anyTime && waiting.length > 0;
  const rule = anyTime
    ? board.party.mode === "leader"
      ? "The leader (or the host) locks it in when it looks right."
      : "The host locks it in when it looks right."
    : "Everyone taps I'm in, then the host locks it in.";
  return (
    <section className="section plan-view" aria-labelledby={id} data-testid="plan-view">
      <h2 id={id}>Lock in the plan{plan.revision > 1 ? ` (revision ${plan.revision})` : ""}</h2>
      <p className="hint">{rule} Nothing gets built until then.</p>
      <ul className="plan-lanes plan-lane-grid" aria-label="What gets built">
        {lanes.map((l) => (
          <li key={l.id} className="plan-lane" style={seatStyle(l.seatIndex)} data-testid="plan-lane" data-lane-id={l.id}>
            <span className="seat-avatar small" aria-hidden="true">
              {l.open ? "+" : initial(l.owner)}
            </span>
            <div className="plan-lane-text">
              <strong>{l.name}</strong>
              <span className="plan-lane-goal">{l.goal}</span>
              <span className="plan-lane-meta">
                {l.open ? "Open lane" : l.owner} · {l.tasks.length} {l.tasks.length === 1 ? "task" : "tasks"}
              </span>
            </div>
            {/* UI-9: an open lane reads as open, with one tap to claim it (else the Director's worker builds it). */}
            {l.open && me && (
              <button type="button" className="secondary plan-lane-claim" data-testid="lane-claim" aria-label={`Claim ${l.name}`} onClick={() => send({ v, type: "claim-lane", laneId: l.id })}>
                Claim
              </button>
            )}
          </li>
        ))}
      </ul>
      {eta && (
        <p className="plan-time" data-testid="plan-eta">
          Should take {eta}.{note ? ` ${note}` : ""}
        </p>
      )}
      <ReadyCheck people={board.members.map((m) => ({ name: m.name, seatIndex: seatIndexOf(board, m.id), ready: ready.has(m.id) }))} />
      {plan.rejections.length > 0 && (
        <ul className="rejections" aria-label="Notes">
          {plan.rejections.map((r) => (
            <li key={r.memberId}>
              {memberName(board, r.memberId)}: {r.reason}
            </li>
          ))}
        </ul>
      )}
      {session.stage === "revising" ? (
        <p className="hint">The Producer is writing the next revision…</p>
      ) : (
        <div className="plan-actions">
          {canLock ? (
            <>
              <PrimaryAction data-testid="lock-in" disabled={lockOff} aria-describedby={lockOff ? `${id}-wait` : undefined} onClick={() => send({ v, type: "lock-plan" })}>
                Lock it in
              </PrimaryAction>
              {lockOff && (
                <p className="hint" id={`${id}-wait`} data-testid="lock-waiting">
                  Waiting for {waiting.map((m) => m.name).join(", ")}
                </p>
              )}
            </>
          ) : (
            <button
              type="button"
              className={iAmIn ? "secondary im-in on" : "im-in"}
              data-testid="im-in"
              aria-pressed={iAmIn}
              onClick={() => send({ v, type: "ready", ready: !iAmIn })}
            >
              {iAmIn ? "You're in ✓" : "I'm in"}
            </button>
          )}
          <button type="button" className="link" data-testid="send-back" onClick={() => setRejecting(!rejecting)} aria-expanded={rejecting}>
            Send back with a note
          </button>
        </div>
      )}
      {rejecting && session.stage === "approval" && (
        <form
          className="row reject"
          onSubmit={(e) => {
            e.preventDefault();
            const t = reason.trim();
            if (!t) return;
            send({ v, type: "reject-plan", reason: t.slice(0, 4000) });
            setReason("");
            setRejecting(false);
          }}
        >
          <label htmlFor={`${id}-why`}>{isHost || canLock ? "What should the Producer change?" : "What should change? (goes to the host)"}</label>
          <input id={`${id}-why`} value={reason} maxLength={4000} onChange={(e) => setReason(e.target.value)} />
          <button type="submit" disabled={!reason.trim()}>
            Send back
          </button>
        </form>
      )}
    </section>
  );
}
