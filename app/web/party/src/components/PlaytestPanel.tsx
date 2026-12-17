import { useEffect, useId, useState } from "react";
import { PROTOCOL_VERSION, type BoardState, type ClientMessage, type Session } from "@buildparty/protocol";
import { canSteer, memberName } from "../lib/board";
import { partyServerUrl } from "../net/config";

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

/** The feedback form: fun 1 to 5 and one thing to change (the same answers the buddy asks for in chat). */
function FeedbackForm({ send }: { send: Send }) {
  const id = useId();
  const [fun, setFun] = useState<number>();
  const [note, setNote] = useState("");
  return (
    <form
      className="feedback-form"
      aria-label="Your feedback"
      onSubmit={(e) => {
        e.preventDefault();
        const t = note.trim();
        send({ v, type: "playtest", ...(fun ? { fun } : {}), ...(t ? { note: t.slice(0, 4000) } : {}) });
      }}
    >
      <fieldset className="fun">
        <legend>Fun 1 to 5?</legend>
        {[1, 2, 3, 4, 5].map((n) => (
          <button key={n} type="button" className={`fun-score${fun === n ? " mine" : ""}`} aria-pressed={fun === n} aria-label={`Fun ${n} of 5`} onClick={() => setFun(n)}>
            {n}
          </button>
        ))}
      </fieldset>
      <label htmlFor={`${id}-note`}>One thing to change?</label>
      <input id={`${id}-note`} value={note} maxLength={500} placeholder="e.g. the jump feels too short" onChange={(e) => setNote(e.target.value)} />
      <button type="submit" disabled={!fun && !note.trim()}>
        Send feedback
      </button>
      <p className="hint">Or answer your buddy in chat. What you send here is shared with the group.</p>
    </form>
  );
}

/** Playtest: the host starts it on a built game; everyone plays the frozen version, then gives feedback; the Director's next sprint. */
export function PlaytestPanel({ board, me, session, send }: { board: BoardState; me?: string; session: Session; send: Send }) {
  const id = useId();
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
    <section className="section playtest" aria-labelledby={id}>
      <h2 id={id}>Playtest{pt ? ` · version ${pt.version}` : ""}</h2>
      {pt?.stage === "playing" && (
        <>
          <p>
            Everyone plays the same frozen version.{" "}
            <a className="button play-version" href={playHref(pt.playUrl)} target="_blank" rel="noopener">
              Play version {pt.version}
            </a>
          </p>
          <p className="hint" aria-live="polite">
            {clock(pt.endsAt - now)} left, then your buddy asks two quick questions.
          </p>
          {steer && (
            <button type="button" className="secondary" onClick={() => send({ v, type: "playtest-end" })}>
              End playtest
            </button>
          )}
        </>
      )}
      {pt?.stage === "feedback" && !mine?.done && <FeedbackForm send={send} />}
      {(pt?.stage === "playing" || pt?.stage === "feedback") && mine?.done && <p className="thanks">Thanks, your feedback is in.</p>}
      {pt?.stage === "feedback" && (
        <p className="hint">
          {answered} of {board.members.filter((m) => m.connected).length} answered · {clock(pt.endsAt - now)} left
        </p>
      )}
      {pt?.stage === "proposing" && <p className="hint">The Director is reading your notes…</p>}
      {pt?.stage === "failed" && pt.detail && <p className="hint">{pt.detail}</p>}
      {session.sprint && pt?.stage === "proposed" && (session.stage === "approval" || session.stage === "revising") && <SprintTasks board={board} session={session} />}
      {canStart && steer && (
        <div className="row playtest-start">
          <label htmlFor={`${id}-min`}>Play for</label>
          <select id={`${id}-min`} value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>
            {[1, 3, 5, 10, 15].map((m) => (
              <option key={m} value={m}>
                {m} min
              </option>
            ))}
          </select>
          <button type="button" onClick={() => send({ v, type: "playtest-start", minutes })}>
            Playtest
          </button>
        </div>
      )}
      {canStart && !steer && !pt && <p className="hint">The host starts a playtest when everyone is ready.</p>}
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

/** Version history: play links and average fun; the host can roll back after a confirm. */
export function VersionHistory({ board, me, session, send }: { board: BoardState; me?: string; session: Session; send: Send }) {
  const id = useId();
  const [confirm, setConfirm] = useState<number>();
  const versions = session.versions;
  if (!versions?.length) return null;
  const host = !!me && me === board.party.hostId;
  const busy = session.stage === "building" || ["playing", "feedback", "proposing"].includes(session.playtest?.stage ?? "");
  return (
    <section className="section versions" aria-labelledby={id}>
      <h2 id={id}>Versions</h2>
      <ul>
        {[...versions].reverse().map((ver) => (
          <li key={ver.n} className={ver.current ? "current" : undefined}>
            <a href={playHref(ver.playUrl)} target="_blank" rel="noopener">
              Version {ver.n}
            </a>
            <span className="fun-avg">{ver.avgFun !== undefined ? ` · fun ${ver.avgFun.toFixed(1)} of 5` : " · no scores"}</span>
            <span className="hint"> · {ver.notes} note{ver.notes === 1 ? "" : "s"}</span>
            {ver.current && <span className="tag">current</span>}
            {host && !ver.current && !busy && confirm !== ver.n && (
              <button type="button" className="link" aria-label={`Roll back to version ${ver.n}`} onClick={() => setConfirm(ver.n)}>
                Roll back
              </button>
            )}
            {confirm === ver.n && (
              <div className="confirm" role="alertdialog" aria-label={`Confirm roll back to version ${ver.n}`}>
                <p>Roll the game back to version {ver.n}? Its files come back as a new change; you can roll forward again later.</p>
                <button
                  type="button"
                  onClick={() => {
                    send({ v, type: "rollback", version: ver.n, confirm: true });
                    setConfirm(undefined);
                  }}
                >
                  Yes, roll back
                </button>
                <button type="button" className="secondary" onClick={() => setConfirm(undefined)}>
                  Cancel
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
