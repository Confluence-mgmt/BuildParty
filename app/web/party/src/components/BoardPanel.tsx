import { useId } from "react";
import { PROTOCOL_VERSION, type BoardState, type Card, type ClientMessage, type Task } from "@buildparty/protocol";
import { memberName, score, shownLinks } from "../lib/board";

const v = PROTOCOL_VERSION;
type Send = (msg: ClientMessage) => void;

export function BoardPanel({ board, me, send, onChat }: { board: BoardState; me?: string; send: Send; onChat?: () => void }) {
  return (
    <div className="board">
      <Cards board={board} me={me} send={send} onChat={onChat} />
      <Lanes board={board} me={me} send={send} />
      <Tasks board={board} />
    </div>
  );
}

function Cards({ board, me, send, onChat }: { board: BoardState; me?: string; send: Send; onChat?: () => void }) {
  const id = useId();
  // Newest first, so a fresh pitch shows at the top on a phone.
  const cards = [...board.cards].reverse();
  return (
    <section aria-labelledby={id} className="section">
      <h2 id={id}>Pitches</h2>
      {cards.length === 0 ? (
        <div className="empty-state">
          <p className="empty-icon" aria-hidden="true">
            💡
          </p>
          <p className="empty">No pitches yet. Tell your buddy your idea and it will post one.</p>
          {onChat && (
            <button type="button" className="secondary" onClick={onChat}>
              Tell my buddy an idea
            </button>
          )}
        </div>
      ) : (
        <ul className="cards">
          {cards.map((c) => (
            <li key={c.id}>
              <CardView board={board} card={c} me={me} send={send} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

const KIND_LABEL: Record<Card["kind"], string> = { pitch: "pitch", idea: "idea", objection: "objection", merged: "merged pitch" };

function CardView({ board, card, me, send }: { board: BoardState; card: Card; me?: string; send: Send }) {
  const titleId = useId();
  const mine = me ? card.votes[me] ?? 0 : 0;
  const votable = card.kind !== "objection";
  const parents = (card.parentIds ?? []).map((pid) => board.cards.find((c) => c.id === pid)?.title ?? pid);
  const links = shownLinks(card);
  const cast = (value: 1 | -1) => send({ v, type: "vote", cardId: card.id, value: mine === value ? 0 : value });
  return (
    <article aria-labelledby={titleId} className={`card card-${card.kind}`} data-card-id={card.id}>
      <header>
        <span className="kind">{KIND_LABEL[card.kind]}</span>
        <span className="author">{memberName(board, card.authorId)}</span>
      </header>
      <h3 id={titleId}>{card.title}</h3>
      <p>{card.oneLine}</p>
      {parents.length > 0 && (
        <div className="parents">
          <span id={`${titleId}-m`}>Merges</span>
          <ul aria-labelledby={`${titleId}-m`}>
            {parents.map((t, i) => (
              <li key={i}>{t}</li>
            ))}
          </ul>
        </div>
      )}
      {links.length > 0 && (
        <ul className="refs" aria-label="References">
          {links.map((l, i) => (
            <li key={i} className={`ref ref-${l.kind}`}>
              {l.kind === "game" ? (
                l.value
              ) : /^https?:\/\//i.test(l.value) ? (
                <a href={l.value} target="_blank" rel="noopener noreferrer">
                  {l.kind === "image" ? "Image" : "Link"}: {l.value.replace(/^https?:\/\//i, "").slice(0, 60)}
                </a>
              ) : (
                l.value
              )}
            </li>
          ))}
        </ul>
      )}
      {votable && (
        <footer className="votes">
          <button
            type="button"
            className="vote up"
            aria-pressed={mine === 1}
            aria-label={`Vote up ${card.title}`}
            onClick={() => cast(1)}
          >
            ▲
          </button>
          <span className="score" role="img" aria-label={`Score ${score(card)}`}>
            {score(card)}
          </span>
          <button
            type="button"
            className="vote down"
            aria-pressed={mine === -1}
            aria-label={`Vote down ${card.title}`}
            onClick={() => cast(-1)}
          >
            ▼
          </button>
        </footer>
      )}
    </article>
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
