import { useEffect, useId, useState } from "react";
import { PROTOCOL_VERSION, type BoardState, type ClientMessage, type Phase, type Session } from "@buildparty/protocol";
import { canSteer, memberName } from "../lib/board";
import { partyServerUrl } from "../net/config";
import { PlaytestPanel, VersionHistory } from "./PlaytestPanel";
import { StyleVote } from "./board/StyleVote";
import type { BudgetApi, BudgetMeterView } from "../lib/budget";
import { aboutTime, buildMinutes, planUsageNote } from "../lib/usage";

const v = PROTOCOL_VERSION;
type Send = (msg: ClientMessage) => void;

const PHASE_LABEL: Record<Phase, string> = {
  lobby: "Lobby",
  ideate: "Ideate together",
  realize: "Realize together",
  implement: "Implement together",
  play: "Play",
};

/** One line on what is happening now, for everyone (T-15). */
export function phaseLine(board: BoardState, session?: Session): string {
  const s = session?.stage;
  const pt = session?.playtest;
  if (pt?.stage === "playing") return `Playtest: everyone plays version ${pt.version}.`;
  if (pt?.stage === "feedback") return "Playtest over: tell your buddy how fun it was and one thing to change.";
  if (pt?.stage === "proposing") return "The Director is turning your notes into the next sprint.";
  if (s === "approval" && session?.sprint && pt?.stage === "proposed") return "The next sprint is on the Board. Approve it, or send it back with a reason.";
  if (s === "built") return "Your game is built. Play it together!";
  if (s === "building") return session?.build?.detail ? `Building: ${session.build.detail}` : "The studio is building the game, lane by lane.";
  if (s === "failed") return session?.build?.detail ?? "Something went wrong; the host can try again.";
  if (s === "questions") return "Quick group votes: how the game looks, sounds and plays.";
  if (s === "approval") return "The plan is on the Board. Approve it, or send it back with a reason.";
  if (s === "revising") return "The Producer is revising the plan.";
  if (s === "approved") return "Plan approved. The build starts now.";
  switch (board.party.phase) {
    case "lobby":
      return "Waiting for friends. The host starts ideating when everyone is in.";
    case "ideate": {
      const d = session?.director?.stage;
      // T-30: a remix party starts from the original (the Director's base card links the party's game).
      const slug = board.party.gameSlug;
      const remix = !!slug && board.cards.some((c) => c.authorId === "director" && c.kind === "pitch" && (c.links ?? []).some((l) => l.kind === "game" && l.value === slug));
      if (remix && d === "review") {
        return board.party.mode === "leader"
          ? "Remix: tell your buddy what to change; the leader picks which changes to take."
          : "Remix: tell your buddy what to change, then vote on each change. Vote up the original to keep it as it is.";
      }
      if (d === "vote") return "Vote for the game you want to make (tap the arrows on the cards).";
      if (d === "review") return "The leader picks which suggestions to take.";
      if (d === "vibes") return "Vote for a vibe; the Director turns it into pitches.";
      return "Tell your buddy your game idea; it puts your pitch on the Board.";
    }
    default:
      return "";
  }
}

/** The phase banner: phase, game, what to do now, the host's skip, and the play link once built. */
export function PhaseBanner({ board, me, session, send }: { board: BoardState; me?: string; session?: Session; send: Send }) {
  // The play link is a path on the party server (or absolute): resolve it against the server, not the client.
  const play = session?.build?.playUrl ? new URL(session.build.playUrl, `${partyServerUrl()}/`).href : undefined;
  const steer = canSteer(board, me);
  return (
    <header className="phase-banner" aria-label="Phase" data-testid="phase-banner">
      <div className="phase-row">
        <span className="phase-name">{PHASE_LABEL[board.party.phase]}</span>
        {board.party.gameSlug && <span className="game-name">{board.party.gameSlug}</span>}
      </div>
      <p className="phase-line">{phaseLine(board, session)}</p>
      <div className="row">
        {play && (
          <a className="play-link button" href={play} target="_blank" rel="noopener">
            Play the game
          </a>
        )}
        {steer && session?.director?.canSkip && board.party.phase === "ideate" && (
          <button type="button" className="secondary" onClick={() => send({ v, type: "skip-wait" })}>
            Skip the wait
          </button>
        )}
      </div>
    </header>
  );
}

function useNow(ms = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

/** The open realize question as a quick vote; the recommended answer is preselected for anyone who does not vote. */
export function RealizeVote({ board, me, session, send }: { board: BoardState; me?: string; session: Session; send: Send }) {
  const q = session.question;
  const id = useId();
  const [own, setOwn] = useState("");
  const now = useNow();
  if (!q) return null;
  // UI-3: the hidden style vote has its own screen (three big frames, the vote bar, the reveal).
  if (q.hidden && q.step === "artStyle") return <StyleVote board={board} me={me} session={session} send={send} />;
  const mine = me ? q.votes[me] : undefined;
  const counts: Record<string, number> = {};
  for (const val of Object.values(q.votes)) counts[val] = (counts[val] ?? 0) + 1;
  const left = Math.max(0, Math.ceil((q.deadline - now) / 1000));
  const steer = canSteer(board, me);
  const frames = q.step === "artStyle" ? board.cards.filter((c) => c.id.startsWith("style-") && c.imageUrl) : [];
  const frameFor = (optId: string) => frames.find((c) => c.id === `style-${optId}` || c.id.startsWith(`style-${optId}-`));
  return (
    <section className="section realize-vote" aria-labelledby={id}>
      <h2 id={id}>Group vote</h2>
      <p className="question">{q.text}</p>
      <ul className={`options${frames.length ? " with-frames" : ""}`}>
        {q.options.map((o, i) => {
          const letter = String.fromCharCode(97 + i);
          const frame = frameFor(o.id);
          const picked = mine === o.id || (!mine && o.id === q.recommended);
          return (
            <li key={o.id}>
              <button
                type="button"
                className={`option${mine === o.id ? " mine" : ""}`}
                aria-pressed={mine === o.id}
                aria-label={`Vote ${letter}: ${o.label}${o.id === q.recommended ? " (recommended)" : ""}`}
                onClick={() => send({ v, type: "realize-vote", answer: o.id })}
              >
                {frame?.imageUrl && <img src={frame.imageUrl} alt={`Style ${letter}`} loading="lazy" />}
                <span className="letter" aria-hidden="true">
                  {letter}
                </span>
                <span className="label">{o.label}</span>
                {o.id === q.recommended && <span className="tag">recommended</span>}
                <span className="count" aria-hidden="true">
                  {counts[o.id] ?? 0}
                </span>
                {picked && !mine && <span className="visually-hidden">(yours unless you vote)</span>}
              </button>
              {steer && (
                <button type="button" className="link lock" aria-label={`Lock ${letter}: ${o.label}`} onClick={() => send({ v, type: "realize-vote", answer: o.id, lock: true })}>
                  lock
                </button>
              )}
            </li>
          );
        })}
      </ul>
      <form
        className="row own-words"
        onSubmit={(e) => {
          e.preventDefault();
          const t = own.trim();
          if (t) send({ v, type: "realize-vote", answer: t.slice(0, 200) });
          setOwn("");
        }}
      >
        <label htmlFor={`${id}-own`} className="visually-hidden">
          Your own answer
        </label>
        <input id={`${id}-own`} placeholder="…or in your own words" value={own} maxLength={200} onChange={(e) => setOwn(e.target.value)} />
        <button type="submit" className="secondary" disabled={!own.trim()}>
          Vote
        </button>
      </form>
      <p className="hint">
        {Object.keys(q.votes).length} of {board.members.filter((m) => m.connected).length} voted · {left > 0 ? `${left}s left, then the rest take the recommended answer` : "settling…"}
      </p>
    </section>
  );
}

/**
 * The plan approval screen: what will be built, how long it should take, who
 * approved, approve, or send it back with a reason. T-48: the host also sees
 * a light usage note ("Uses about 3% of this month's building") when the
 * share is worth mentioning; never money.
 */
export function PlanApproval({ board, me, session, send, usage }: { board: BoardState; me?: string; session: Session; send: Send; usage?: BudgetApi }) {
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
  if (!plan || (session.stage !== "approval" && session.stage !== "revising")) return null;
  const approved = !!me && plan.approvals.includes(me);
  const rule =
    plan.rule === "majority" ? `Most of the group approves (${Math.floor(board.members.length / 2) + 1} of ${board.members.length}).` : plan.rule === "leader" ? "The leader (or host) approves." : "The host approves.";
  const tasks = board.tasks.filter((t) => t.status === "todo");
  const busyLanes = board.lanes.filter((l) => tasks.some((t) => t.laneId === l.id)).length;
  const time = tasks.length ? aboutTime(buildMinutes(tasks.length, busyLanes)) : undefined;
  const note = isHost ? planUsageNote(meter, tasks.length) : undefined;
  return (
    <section className="section plan-approval" aria-labelledby={id}>
      <h2 id={id}>Approve the plan{plan.revision > 1 ? ` (revision ${plan.revision})` : ""}</h2>
      <p className="hint">{rule} Nothing gets built until then.</p>
      <ul className="plan-lanes" aria-label="What gets built">
        {board.lanes.map((l) => {
          const mine = tasks.filter((t) => t.laneId === l.id);
          return (
            <li key={l.id}>
              <strong>{l.name}</strong> · {l.ownerId ? memberName(board, l.ownerId) : "Director"} · {mine.length} tasks
              {mine.length > 0 && (
                <ul className="plan-tasks">
                  {mine.slice(0, 4).map((t) => (
                    <li key={t.id}>{t.title}</li>
                  ))}
                  {mine.length > 4 && <li className="hint">and {mine.length - 4} more</li>}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
      {time && (
        <p className="plan-time">
          Should take {time}.{note ? ` ${note}` : ""}
        </p>
      )}
      {plan.approvals.length > 0 && <p className="approvals">Approved by {plan.approvals.map((m) => memberName(board, m)).join(", ")}</p>}
      {plan.rejections.length > 0 && (
        <ul className="rejections" aria-label="Worries">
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
        <div className="row actions">
          <button type="button" disabled={approved} onClick={() => send({ v, type: "approve-plan" })}>
            {approved ? "You approved" : "Approve plan"}
          </button>
          <button type="button" className="secondary" onClick={() => setRejecting(!rejecting)} aria-expanded={rejecting}>
            Send it back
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
          <label htmlFor={`${id}-why`}>What should change?</label>
          <input id={`${id}-why`} value={reason} maxLength={4000} onChange={(e) => setReason(e.target.value)} />
          <button type="submit" disabled={!reason.trim()}>
            Send back
          </button>
        </form>
      )}
    </section>
  );
}

/** What needs everyone now: the open realize vote or the plan approval. Shown on top of the Board. */
export function NowPanel({ board, me, session, send, usage }: { board: BoardState; me?: string; session?: Session; send: Send; usage?: BudgetApi }) {
  if (!session) return null;
  return (
    <div className="now">
      {session.question && <RealizeVote board={board} me={me} session={session} send={send} />}
      <PlaytestPanel board={board} me={me} session={session} send={send} />
      <PlanApproval board={board} me={me} session={session} send={send} usage={usage} />
      {session.answers && session.answers.length > 0 && !session.question && session.stage === "questions" && <p className="hint">Settling the answers…</p>}
      <VersionHistory board={board} me={me} session={session} send={send} />
    </div>
  );
}
