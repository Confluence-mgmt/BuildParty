import { useEffect, useId, useState } from "react";
import { PROTOCOL_VERSION, type BoardState, type ClientMessage, type PlaytestTag, type Session } from "@buildparty/protocol";
import { canSteer, memberName } from "../lib/board";
import { partyServerUrl } from "../net/config";
import { PrimaryAction, SavePointTimeline } from "./ui";
import { isRobloxSession } from "../lib/roblox";
import { usePlay } from "./play/PlayContext";
import { canRewind, REWIND_NOTE, savePoints } from "./play/savePoints";
import "./play/play.css";

const v = PROTOCOL_VERSION;
type Send = (msg: ClientMessage) => void;

/** A play link from the server (a path on the party server, or absolute). */
export const playHref = (url: string) => new URL(url, `${partyServerUrl()}/`).href;

function useNow(ms = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

const clock = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/** UI-5: the fun card's tag chips (spec row 8). */
export const FUN_TAGS: { id: PlaytestTag; label: string }[] = [
  { id: "too-hard", label: "too hard" },
  { id: "too-easy", label: "too easy" },
  { id: "confusing", label: "confusing" },
  { id: "more", label: "more!" },
];

/**
 * UI-5: the fun card after a session: "How fun? 1 to 5", tag chips, one thing
 * to change, and "Say more", which keeps the score and tags and lets the buddy
 * ask the rest in chat. Same T-16 data as the buddy's questions, plus tags.
 */
function FunCard({ send, version }: { send: Send; version: number }) {
  const id = useId();
  const { onChat } = usePlay();
  const [fun, setFun] = useState<number>();
  const [tags, setTags] = useState<PlaytestTag[]>([]);
  const [note, setNote] = useState("");
  const toggle = (t: PlaytestTag) => setTags((cur) => (cur.includes(t) ? cur.filter((x) => x !== t) : [...cur, t]));
  const picked = { ...(fun ? { fun } : {}), ...(tags.length ? { tags } : {}) };
  return (
    <form
      className="fun-card"
      aria-label="Your feedback"
      data-testid="fun-card"
      onSubmit={(e) => {
        e.preventDefault();
        const t = note.trim();
        send({
          v,
          type: "playtest",
          ...picked,
          ...(t ? { note: t.slice(0, 4000) } : {}),
        });
      }}
    >
      <h3 id={`${id}-q`}>How fun was v{version}? 1 to 5</h3>
      <fieldset className="fun-scores" aria-labelledby={`${id}-q`}>
        <legend>Fun 1 to 5?</legend>
        {[1, 2, 3, 4, 5].map((n) => (
          <button key={n} type="button" className={`fun-score${fun === n ? " mine" : ""}`} aria-pressed={fun === n} aria-label={`Fun ${n} of 5`} onClick={() => setFun(n)}>
            {n}
          </button>
        ))}
      </fieldset>
      <div className="fun-tags" role="group" aria-label="How it felt">
        {FUN_TAGS.map((t) => (
          <button key={t.id} type="button" data-testid={`fun-tag-${t.id}`} aria-pressed={tags.includes(t.id)} onClick={() => toggle(t.id)}>
            {t.label}
          </button>
        ))}
      </div>
      <label htmlFor={`${id}-note`}>One thing to change?</label>
      <input id={`${id}-note`} value={note} maxLength={500} placeholder="e.g. the jump feels too short" onChange={(e) => setNote(e.target.value)} />
      <div className="row">
        <button type="submit" data-testid="fun-send" disabled={!fun && !note.trim() && !tags.length}>
          Send feedback
        </button>
        <button
          type="button"
          className="secondary"
          data-testid="fun-say-more"
          onClick={() => {
            send({ v, type: "playtest", ...picked, more: true });
            onChat();
          }}
        >
          Say more
        </button>
      </div>
      <p className="hint">Say more to tell your buddy in your own words. What you send is shared with the group.</p>
    </form>
  );
}

/**
 * Playtest, play-first (UI-5, spec row 8): the game is the Stage with a big
 * Play in the centre; the host starts a playtest on a built game; everyone
 * plays the frozen version, then the fun card; the Director's next sprint.
 */
export function PlaytestPanel({ board, me, session, send }: { board: BoardState; me?: string; session: Session; send: Send }) {
  const id = useId();
  const play = usePlay();
  const [minutes, setMinutes] = useState(5);
  const now = useNow();
  const steer = canSteer(board, me);
  const pt = session.playtest;
  const live = pt && (pt.stage === "playing" || pt.stage === "feedback" || pt.stage === "proposing");
  const canStart = session.stage === "built" && !live;
  if (!pt && !canStart) return null;
  const mine = me ? pt?.responses.find((r) => r.memberId === me) : undefined;
  const answered = pt?.responses.filter((r) => r.done).length ?? 0;
  return (
    <section className="section playtest play-stage" aria-labelledby={id} data-testid="play-stage">
      {pt?.stage === "playing" ? (
        <div className="play-hero">
          <h2 id={id}>Playtest · version {pt.version}</h2>
          <p>Everyone plays the same frozen version.</p>
          <PrimaryAction className="play-cta" data-testid="play-big" onClick={() => play.playVersion(pt.version, pt.playUrl)}>
            Play version {pt.version}
          </PrimaryAction>
          <p className="hint" aria-live="polite">
            {clock(pt.endsAt - now)} left, then a quick fun check.
          </p>
          <div className="row">
            <a className="play-tab" data-testid="play-version-link" href={playHref(pt.playUrl)} target="_blank" rel="noopener">
              Open in a new tab
            </a>
            {steer && (
              <button type="button" className="secondary" onClick={() => send({ v, type: "playtest-end" })}>
                End playtest
              </button>
            )}
          </div>
        </div>
      ) : canStart ? (
        <div className="play-hero">
          <h2 id={id}>Playtest</h2>
          <p>Your game is built. Jump in, then playtest it together.</p>
          <PrimaryAction className="play-cta" data-testid="play-big" onClick={play.playWorld}>
            Play
          </PrimaryAction>
          {steer ? (
            <div className="row playtest-start">
              <label htmlFor={`${id}-min`}>Play for</label>
              <select id={`${id}-min`} value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>
                {[1, 3, 5, 10, 15].map((m) => (
                  <option key={m} value={m}>
                    {m} min
                  </option>
                ))}
              </select>
              <button type="button" data-testid="playtest-start" onClick={() => send({ v, type: "playtest-start", minutes })}>
                Playtest
              </button>
            </div>
          ) : (
            !pt && <p className="hint">The host starts a playtest when everyone is ready.</p>
          )}
        </div>
      ) : (
        <h2 id={id}>Playtest{pt ? ` · version ${pt.version}` : ""}</h2>
      )}
      {pt?.stage === "feedback" && !mine?.done && <FunCard send={send} version={pt.version} />}
      {(pt?.stage === "playing" || pt?.stage === "feedback") && mine?.done && <p className="thanks">Thanks, your feedback is in.</p>}
      {pt?.stage === "feedback" && (
        <p className="hint">
          {answered} of {board.members.filter((m) => m.connected).length} answered · {clock(pt.endsAt - now)} left
        </p>
      )}
      {pt?.stage === "proposing" && <p className="hint">The Director is reading your notes…</p>}
      {pt?.stage === "failed" && pt.detail && <p className="hint">{pt.detail}</p>}
      {session.sprint && pt?.stage === "proposed" && (session.stage === "approval" || session.stage === "revising") && <SprintTasks board={board} session={session} />}
    </section>
  );
}

/** The Director's next sprint: each task with the notes that caused it. */
function SprintTasks({ board, session }: { board: BoardState; session: Session }) {
  const s = session.sprint!;
  const note = (nid: string) => s.notes.find((n) => n.id === nid);
  return (
    <div className="sprint">
      <p>The Director turned your notes into the next sprint. Approve it below, or send it back.</p>
      <ul className="sprint-tasks">
        {s.tasks.map((t) => (
          <li key={t.taskId}>
            <strong>{t.title}</strong> · {board.lanes.find((l) => l.id === t.laneId)?.name ?? t.laneId}
            <ul className="because" aria-label="Because">
              {t.noteIds.map((nid) => {
                const n = note(nid);
                if (!n) return null;
                return (
                  <li key={nid}>
                    {memberName(board, n.memberId)}
                    {n.fun ? ` (fun ${n.fun})` : ""}
                    {n.text ? `: "${n.text}"` : ""}
                  </li>
                );
              })}
            </ul>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * UI-5: save points, not versions (spec 1.8): "v3 · Jumps higher · Ana · 8
 * min ago · Rewind here". Rewind asks to confirm (naming what changes) and
 * then uses T-16's rollback; only the host rewinds.
 */
export function VersionHistory({ board, me, session }: { board: BoardState; me?: string; session: Session; send: Send }) {
  const id = useId();
  const play = usePlay();
  const versions = session.versions;
  const now = useNow(30_000);
  if (!versions?.length) return null;
  const current = versions.find((x) => x.current)?.n ?? versions.at(-1)!.n;
  const host = !!me && me === board.party.hostId;
  const can = canRewind(board, me, session);
  return (
    <section className="section save-points-section" aria-labelledby={id} data-testid="save-points">
      <h2 id={id}>Save points</h2>
      <SavePointTimeline points={savePoints(board, versions, now)} current={current} onRewind={can ? (n) => play.askRewind(n) : undefined} />
      <p className="hint">{host ? (can ? REWIND_NOTE : "You can rewind once the build or playtest is done.") : "The host can rewind to any save point."}</p>
      {/* UI-9: once there is a game, the host publishes it from here (Roblox games publish from their own card). */}
      {host && board.party.gameSlug && !isRobloxSession(session) && (
        <div className="publish-cta">
          <a className="button" href={`/me/publish?game=${encodeURIComponent(board.party.gameSlug)}`} data-testid="publish-game">
            Publish to the gallery
          </a>
          <span className="hint">Pick a save point, a title and who can see it.</span>
        </div>
      )}
    </section>
  );
}
