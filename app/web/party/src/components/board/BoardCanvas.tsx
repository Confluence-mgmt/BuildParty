import { useId, useRef, type PointerEvent } from "react";
import { PROTOCOL_VERSION, type BoardState, type Card, type ClientMessage } from "@buildparty/protocol";
import { StickyCard, initial, seatStyle } from "../ui";
import { memberName, score, shownLinks } from "../../lib/board";
import { seatIndexOf } from "../../lib/seatColour";
import { FRAMES, agentsOn, dotsOf, frameOf, picksLeft, sessionOf, winners } from "../../lib/votes";
import { VoteBar } from "./VoteBar";
import "./board.css";

const v = PROTOCOL_VERSION;
type Send = (msg: ClientMessage) => void;

const KIND_LABEL: Record<Card["kind"], string> = { pitch: "pitch", idea: "idea", objection: "objection", merged: "merged pitch", asset: "start from this" };
/** A swipe this far sideways (px) picks (right) or un-picks (left) a card on a phone. */
const SWIPE = 60;

/**
 * UI-3: the Board as a canvas of sticky cards in the poster's colour, in
 * three starter frames (Game idea, World, Rules), with the vote bar on top
 * while a vote runs. On a phone the frames stack and a card takes a swipe.
 */
export function BoardCanvas({ board, me, send, onChat }: { board: BoardState; me?: string; send: Send; onChat?: () => void }) {
  const id = useId();
  // Newest first, so a fresh pitch shows at the top on a phone.
  const cards = [...board.cards].reverse();
  return (
    <section aria-labelledby={id} className="section board-canvas" data-testid="board-canvas">
      <h2 id={id}>Pitches</h2>
      <VoteBar board={board} me={me} send={send} />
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
        <div className="board-frames">
          {FRAMES.map((f) => {
            const inFrame = cards.filter((c) => frameOf(c) === f.id);
            return (
              <section key={f.id} className={`board-frame frame-${f.id}`} aria-labelledby={`${id}-${f.id}`} data-testid={`frame-${f.id}`}>
                <header>
                  <h3 id={`${id}-${f.id}`}>{f.title}</h3>
                  <span className="frame-hint">{f.hint}</span>
                </header>
                {inFrame.length === 0 ? (
                  <p className="empty">Nothing here yet.</p>
                ) : (
                  <ul className="board-cards">
                    {inFrame.map((c) => (
                      <li key={c.id}>
                        <BoardCard board={board} card={c} me={me} send={send} />
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            );
          })}
        </div>
      )}
    </section>
  );
}

function BoardCard({ board, card, me, send }: { board: BoardState; card: Card; me?: string; send: Send }) {
  const titleId = useId();
  const swipe = useRef<{ x: number; y: number } | undefined>(undefined);
  const vs = sessionOf(board, card.id);
  const open = vs?.status === "open";
  const revealed = vs?.status === "revealed";
  const mine = me ? card.votes[me] ?? 0 : 0;
  const votable = card.kind !== "objection";
  const locked = open && !!me && (vs.locked ?? []).includes(me);
  const canPick = open && votable && !!me && !locked && (mine === 1 || picksLeft(board, me) > 0);
  const winner = winners(board).includes(card.id);
  const agent = agentsOn(board, card.id)[0];
  const parents = (card.parentIds ?? []).map((pid) => board.cards.find((c) => c.id === pid)?.title ?? pid);
  const links = shownLinks(card);
  const cast = (value: 1 | -1) => send({ v, type: "vote", cardId: card.id, value: mine === value ? 0 : value });
  const pick = (on: boolean) => {
    if (!canPick || (mine === 1) === on) return;
    send({ v, type: "vote", cardId: card.id, value: on ? 1 : 0 });
  };
  const onDown = (e: PointerEvent) => {
    if (open) swipe.current = { x: e.clientX, y: e.clientY };
  };
  const onUp = (e: PointerEvent) => {
    const s = swipe.current;
    swipe.current = undefined;
    if (!s) return;
    const dx = e.clientX - s.x;
    if (Math.abs(dx) >= SWIPE && Math.abs(e.clientY - s.y) < SWIPE / 2) pick(dx > 0);
  };
  const dots = revealed ? dotsOf(card) : [];
  return (
    <div
      className={`board-card card-${card.kind}${winner ? " is-winner" : ""}${open ? " in-vote" : ""}${mine === 1 && open ? " is-picked" : ""}`}
      data-testid="card"
      data-card-id={card.id}
      data-kind={card.kind}
      onPointerDown={onDown}
      onPointerUp={onUp}
      onPointerCancel={() => (swipe.current = undefined)}
    >
      {winner && (
        <span className="board-crown" role="img" aria-label="Winner">
          👑
        </span>
      )}
      {agent && (
        <span className="board-agent" aria-hidden="true" title={agent.agent}>
          {initial(agent.agent)}
        </span>
      )}
      <StickyCard
        title={card.title}
        body={card.oneLine}
        author={memberName(board, card.authorId)}
        seatIndex={seatIndexOf(board, card.authorId)}
        kind={KIND_LABEL[card.kind]}
        agentLine={agent ? `${agent.agent}: ${agent.text}` : undefined}
      >
        <div className="board-card-body" id={titleId}>
          {card.imageUrl && <img className="board-card-image" src={card.imageUrl} alt={`${card.title} (picture)`} loading="lazy" />}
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
          {votable && open && (
            <div className="votes board-pick">
              <button
                type="button"
                className={mine === 1 ? "pick picked" : "pick secondary"}
                data-testid="vote-up"
                aria-pressed={mine === 1}
                aria-label={`${mine === 1 ? "Picked" : "Pick"} ${card.title}`}
                disabled={!canPick}
                onClick={() => pick(mine !== 1)}
              >
                {mine === 1 ? (
                  <>
                    Picked <span aria-hidden="true">✓</span>
                  </>
                ) : (
                  "Pick"
                )}
              </button>
              <span className="pick-hint">{locked ? "You're done" : "Hidden until the reveal"}</span>
            </div>
          )}
          {card.kind !== "objection" && revealed && (
            <div className="votes board-dots">
              <ul className="dots" aria-label={`${dots.length} ${dots.length === 1 ? "pick" : "picks"}`}>
                {dots.map((m, i) => (
                  <li key={m} className="vote-dot" style={seatStyle(seatIndexOf(board, m), { animationDelay: `${i * 120}ms` })} title={memberName(board, m)} />
                ))}
              </ul>
              <span className="score" role="img" aria-label={`Score ${score(card)}`}>
                {score(card)}
              </span>
            </div>
          )}
          {votable && !vs && (
            <div className="votes">
              <button type="button" className="vote up" data-testid="vote-up" aria-pressed={mine === 1} aria-label={`Vote up ${card.title}`} onClick={() => cast(1)}>
                ▲
              </button>
              <span className="score" role="img" aria-label={`Score ${score(card)}`}>
                {score(card)}
              </span>
              <button type="button" className="vote down" data-testid="vote-down" aria-pressed={mine === -1} aria-label={`Vote down ${card.title}`} onClick={() => cast(-1)}>
                ▼
              </button>
            </div>
          )}
        </div>
      </StickyCard>
    </div>
  );
}
