import { useId, useState } from "react";
import { PROTOCOL_VERSION, type BoardState, type Card, type ClientMessage, type Session } from "@buildparty/protocol";
import { VoteSession } from "../ui";
import { canSteer } from "../../lib/board";
import { useNow, voters } from "../../lib/votes";
import "./board.css";

const v = PROTOCOL_VERSION;
type Send = (msg: ClientMessage) => void;

/** The style frame card the Art Director posted for an option (`style-<id>`, or `style-<id>-2`...). */
export function frameFor(board: BoardState, optionId: string): Card | undefined {
  return board.cards.find((c) => c.imageUrl && (c.id === `style-${optionId}` || c.id.startsWith(`style-${optionId}-`)));
}

/**
 * UI-3 style vote (spec 4.5): three large style cards showing our game in
 * each look, the same vote bar as the Board (one pick, the question's timer,
 * who is done), the host's Reveal, and "Describe your own" as a quiet link.
 * Votes are hidden until the question settles (the server sends each friend
 * only their own). Tapping I'm done without a pick takes the recommended look.
 */
export function StyleVote({ board, me, session, send }: { board: BoardState; me?: string; session: Session; send: Send }) {
  const q = session.question;
  const id = useId();
  const now = useNow();
  const [own, setOwn] = useState<string | undefined>(undefined);
  if (!q) return null;
  const mine = me ? q.votes[me] : undefined;
  const voted = q.voted ?? Object.keys(q.votes);
  const done = !!me && voted.includes(me);
  return (
    <section className="section style-vote" aria-labelledby={id} data-testid="style-vote">
      <h2 id={id}>Pick a look</h2>
      <p className="question">{q.text}</p>
      <div className="vote-bar">
        <VoteSession
          pick={1}
          secondsLeft={(q.deadline - now) / 1000}
          done={voted.length}
          total={voters(board)}
          mineDone={done}
          onDone={me && !done ? () => send({ v, type: "realize-vote", answer: "ok" }) : undefined}
        />
        <p className="vote-bar-hint">{done ? "Your pick is in. Everyone sees the votes at the reveal." : "Tap a look. Picks stay hidden until the reveal."}</p>
        {canSteer(board, me) && (
          <button type="button" className="secondary vote-reveal" data-testid="vote-reveal" onClick={() => send({ v, type: "vote-reveal" })}>
            Reveal now
          </button>
        )}
      </div>
      <ul className="style-cards">
        {q.options.map((o, i) => {
          const frame = frameFor(board, o.id);
          const picked = mine === o.id;
          return (
            <li key={o.id}>
              <button
                type="button"
                className={`style-card${picked ? " is-picked" : ""}`}
                data-testid="style-card"
                data-option={o.id}
                aria-pressed={picked}
                onClick={() => send({ v, type: "realize-vote", answer: o.id })}
              >
                {frame?.imageUrl ? (
                  <img src={frame.imageUrl} alt="" loading="lazy" />
                ) : (
                  <span className="style-card-blank" aria-hidden="true">
                    {String.fromCharCode(65 + i)}
                  </span>
                )}
                <span className="style-card-label">
                  <span className="visually-hidden">Pick style {String.fromCharCode(97 + i)}: </span>
                  {o.label}
                </span>
                {o.id === q.recommended && <span className="tag">recommended</span>}
                {picked && <span className="style-card-mine">Your pick ✓</span>}
              </button>
            </li>
          );
        })}
      </ul>
      {own === undefined ? (
        <button type="button" className="link style-own-link" onClick={() => setOwn("")}>
          Describe your own
        </button>
      ) : (
        <form
          className="row own-words"
          onSubmit={(e) => {
            e.preventDefault();
            const t = own.trim();
            if (t) send({ v, type: "realize-vote", answer: t.slice(0, 200) });
            setOwn(undefined);
          }}
        >
          <label htmlFor={`${id}-own`} className="visually-hidden">
            Describe your own look
          </label>
          <input id={`${id}-own`} placeholder="e.g. watercolour at dusk" value={own} maxLength={200} autoFocus onChange={(e) => setOwn(e.target.value)} />
          <button type="submit" className="secondary" disabled={!own.trim()}>
            Vote
          </button>
        </form>
      )}
    </section>
  );
}

/** "Mike", "Mike and Ana", "Mike, Ana and Raj". */
function names(list: string[]): string {
  return list.length < 2 ? (list[0] ?? "") : `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`;
}

/**
 * UI-10: the reveal's short aside. A timeout names who didn't vote (the
 * answer's `defaulted`, UI-10) instead of a warning-like "anyone who didn't
 * vote" line; an older server that sends no names gets no aside.
 */
export function revealAside(a: NonNullable<Session["answers"]>[number], board: BoardState): string | undefined {
  if (a.how === "lock") return "The host locked it in.";
  if (a.how !== "timeout") return undefined;
  const who = (a.defaulted ?? []).map((id) => board.members.find((m) => m.id === id)?.name).filter((n): n is string => !!n);
  return who.length ? `${names(who)} didn't vote, so they took the recommended look.` : undefined;
}

/**
 * The style vote's reveal, once it settled: each look with its count as
 * dots, the winner crowned. Shown on the Board while the party realizes.
 */
export function StyleReveal({ board, session }: { board: BoardState; session?: Session }) {
  const id = useId();
  const a = [...(session?.answers ?? [])].reverse().find((x) => x.step === "artStyle" && x.counts);
  if (!a || board.party.phase !== "realize" || session?.question?.step === "artStyle") return null;
  const opts = session?.styleOptions ?? [];
  const counts = a.counts ?? {};
  const aside = revealAside(a, board);
  const rows = opts.length ? opts : [{ id: a.value ?? "", label: a.label }];
  return (
    <section className="section style-reveal" aria-labelledby={id} data-testid="style-reveal">
      <h2 id={id}>The look</h2>
      <p className="vote-result" role="status">
        {a.label} wins!{aside && <span className="vote-result-how"> ({aside})</span>}
      </p>
      <ul className="style-cards revealed">
        {rows.map((o) => {
          const n = counts[o.id] ?? 0;
          const win = o.id === a.value;
          const frame = frameFor(board, o.id);
          return (
            <li key={o.id}>
              <div className={`style-card${win ? " is-winner" : ""}`}>
                {win && (
                  <span className="board-crown" role="img" aria-label="Winner">
                    👑
                  </span>
                )}
                {frame?.imageUrl && <img src={frame.imageUrl} alt="" loading="lazy" />}
                <span className="style-card-label">{o.label}</span>
                <ul className="dots" aria-label={`${n} ${n === 1 ? "vote" : "votes"}`}>
                  {Array.from({ length: n }, (_, i) => (
                    <li key={i} className="vote-dot" style={{ animationDelay: `${i * 120}ms` }} />
                  ))}
                </ul>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
