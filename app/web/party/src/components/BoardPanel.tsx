import { useId } from "react";
import { PROTOCOL_VERSION, type BoardState, type ClientMessage, type Session, type Task } from "@buildparty/protocol";
import { memberName } from "../lib/board";
import { BoardCanvas } from "./board/BoardCanvas";
import { StyleReveal } from "./board/StyleVote";

const v = PROTOCOL_VERSION;
type Send = (msg: ClientMessage) => void;

/** The Board: UI-3's canvas of sticky cards and votes (plus the style reveal while realizing), then lanes and tasks. */
export function BoardPanel({ board, me, send, onChat, session }: { board: BoardState; me?: string; send: Send; onChat?: () => void; session?: Session }) {
  return (
    <div className="board">
      <StyleReveal board={board} session={session} />
      <BoardCanvas board={board} me={me} send={send} onChat={onChat} />
      <Lanes board={board} me={me} send={send} />
      <Tasks board={board} />
    </div>
  );
}

function Lanes({ board, me, send }: { board: BoardState; me?: string; send: Send }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="section">
      <h2 id={id}>Lanes</h2>
      {board.lanes.length === 0 ? (
        <p className="empty">Lanes appear when the Director proposes a plan.</p>
      ) : (
        <ul className="lanes">
          {board.lanes.map((lane) => {
            const free = !lane.ownerId || lane.ownerId === "director";
            const mineLane = !!me && lane.ownerId === me;
            return (
              <li key={lane.id} aria-labelledby={`${id}-${lane.id}`} className="lane" data-lane-id={lane.id}>
                <span className="lane-name" id={`${id}-${lane.id}`}>
                  {lane.name}
                </span>
                <span className="owner">{memberName(board, lane.ownerId)}</span>
                {free && me && (
                  <button type="button" onClick={() => send({ v, type: "claim-lane", laneId: lane.id })} aria-label={`Claim ${lane.name}`}>
                    Claim
                  </button>
                )}
                {mineLane && (
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => send({ v, type: "claim-lane", laneId: lane.id, release: true })}
                    aria-label={`Release ${lane.name}`}
                  >
                    Release
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

const GATES = ["build", "playtest", "reviewer"] as const;
const GATE_ICON = { pending: "…", pass: "✓", fail: "✗", skipped: "–" } as const;

function Tasks({ board }: { board: BoardState }) {
  const id = useId();
  const laneIds = new Set(board.lanes.map((l) => l.id));
  const groups = [
    ...board.lanes.map((lane) => ({ lane, tasks: board.tasks.filter((t) => t.laneId === lane.id) })),
    // Never hide work: tasks whose lane is missing get their own group.
    { lane: { id: "no-lane", name: "No lane" }, tasks: board.tasks.filter((t) => !laneIds.has(t.laneId)) },
  ].filter((g) => g.tasks.length > 0);
  return (
    <section aria-labelledby={id} className="section">
      <h2 id={id}>Tasks</h2>
      {groups.length === 0 ? (
        <p className="empty">No tasks yet.</p>
      ) : (
        groups.map(({ lane, tasks }) => (
          <div role="group" aria-labelledby={`${id}-${lane.id}`} key={lane.id} className="task-group">
            <h3 id={`${id}-${lane.id}`}>{lane.name}</h3>
            <ul className="tasks">
              {tasks.map((t) => (
                <TaskRow key={t.id} task={t} />
              ))}
            </ul>
          </div>
        ))
      )}
    </section>
  );
}

function TaskRow({ task }: { task: Task }) {
  const id = useId();
  return (
    <li aria-labelledby={id} id={`task-${task.id}`} className={`task task-${task.status}`}>
      <span className="task-title" id={id}>
        {task.title}
      </span>
      <span className={`task-status status-${task.status}`}>{task.status}</span>
      {task.gate && (
      <span className="gates">
        {GATES.map((g) => {
          const r = task.gate![g];
          return (
            <span key={g} className={`badge gate-${r}`} role="img" aria-label={`${g}: ${r}`} title={`${g}: ${r}`}>
              {g} {GATE_ICON[r]}
            </span>
          );
        })}
      </span>
      )}
    </li>
  );
}
