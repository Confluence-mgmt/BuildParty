import { useEffect, useId, useState } from "react";
import { PROTOCOL_VERSION, type BoardState, type ClientMessage, type Phase, type Session } from "@buildparty/protocol";
import { canSteer } from "../lib/board";
import { partyServerUrl } from "../net/config";
import { PlaytestPanel, VersionHistory } from "./PlaytestPanel";
import { StyleVote } from "./board/StyleVote";
import type { BudgetApi } from "../lib/budget";
import { BuildLanes } from "./plan/BuildLanes";
import { PlanView } from "./plan/PlanView";
import { RobloxBuild } from "./RobloxBuild";
import { isRobloxSession } from "../lib/roblox";

/** UI-4: stages that show the build lanes (the Kanban stays up once built, all lanes Ready). */
const BUILD_STAGES = new Set<Session["stage"]>(["approved", "building", "built", "failed"]);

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
  if (s === "approval" && session?.sprint && pt?.stage === "proposed") return "The next sprint is ready. Tap I'm in, or send it back with a note.";
  if (s === "built") return "Your game is built. Play it together!";
  if (s === "building") return session?.build?.detail ? `Building: ${session.build.detail}` : "The studio is building the game, lane by lane.";
  if (s === "failed") return session?.build?.detail ?? "Something went wrong; the host can try again.";
  if (s === "questions") return "Quick group votes: how the game looks, sounds and plays.";
  if (s === "approval") return "The plan is ready. Tap I'm in, then the host locks it in.";
  if (s === "revising") return "The Producer is revising the plan.";
  if (s === "approved") return "Locked in. The build starts now.";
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
        {isRobloxSession(session) && (
          <span className="badge target-badge" data-testid="target-badge" title="Built for Roblox: played in Roblox Studio or a published place">
            Roblox
          </span>
        )}
      </div>
      <p className="phase-line">{phaseLine(board, session)}</p>
      <div className="row">
        {play && (
          <a className="play-link button" href={play} target="_blank" rel="noopener">
            {isRobloxSession(session) ? "Get the Roblox game" : "Play the game"}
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

/** UI-4: the plan view (lane cards, ETA, ready-check, Lock it in); kept under its old name for imports. */
export const PlanApproval = PlanView;

/** What needs everyone now: the open realize vote or the plan approval. Shown on top of the Board. */
export function NowPanel({ board, me, session, send, usage }: { board: BoardState; me?: string; session?: Session; send: Send; usage?: BudgetApi }) {
  if (!session) return null;
  return (
    <div className="now">
      {session.question && <RealizeVote board={board} me={me} session={session} send={send} />}
      <PlaytestPanel board={board} me={me} session={session} send={send} />
      <PlanView board={board} me={me} session={session} send={send} usage={usage} />
      <RobloxBuild session={session} board={board} me={me} send={send} />
      {BUILD_STAGES.has(session.stage) && <BuildLanes board={board} session={session} />}
      {session.answers && session.answers.length > 0 && !session.question && session.stage === "questions" && <p className="hint">Settling the answers…</p>}
      <VersionHistory board={board} me={me} session={session} send={send} />
    </div>
  );
}
