// UI-5: the play-first stage. One provider per party screen holds what is
// being played on the Stage (the live world or a playtest's frozen version)
// and the rewind confirmation, so the stage card, the world panel, the save
// points and the world toast's Undo all share them.
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { PROTOCOL_VERSION as v, type BoardState, type ClientMessage, type PartyGame, type Session } from "@buildparty/protocol";
import { Sheet } from "../ui";
import { canRewind, changeLabel, byName, REWIND_NOTE, rewindChanges } from "./savePoints";

export type PlayTarget = { kind: "world" } | { kind: "version"; version: number; url: string };

export interface PlayApi {
  /** What the Stage plays now (undefined: the party view). */
  playing?: PlayTarget;
  /** Plays the live world on the Stage; starts it first when it is asleep. */
  playWorld(): void;
  /** Plays a playtest's frozen version on the Stage. */
  playVersion(version: number, url: string): void;
  exit(): void;
  /** Hands over to the buddy (phone: the Buddy tab; desktop: the chat box). */
  onChat(): void;
  /** Asks to confirm a rewind to save point n (host only; the sheet names what changes). */
  askRewind(n: number, why?: "undo"): void;
}

const noop = () => {};
const PlayContext = createContext<PlayApi>({
  playWorld: noop,
  playVersion: noop,
  exit: noop,
  onChat: noop,
  askRewind: noop,
});

export const usePlay = () => useContext(PlayContext);

export interface PlayProviderProps {
  board: BoardState;
  me?: string;
  session?: Session;
  game?: PartyGame;
  send: (msg: ClientMessage) => void;
  onChat: () => void;
  children: (api: PlayApi) => ReactNode;
}

export function PlayProvider({ board, me, session, game, send, onChat, children }: PlayProviderProps) {
  const [playing, setPlaying] = useState<PlayTarget>();
  // "Play" on an asleep world: join-world first, then play once it runs.
  const [waiting, setWaiting] = useState(false);
  // The world's status when Play was pressed: only a change into "crashed" gives up the wait.
  const [waitFrom, setWaitFrom] = useState<PartyGame["status"]>();
  const [rewind, setRewind] = useState<{ n: number; why?: "undo" }>();
  const running = game?.status === "running";
  if (waiting && running) {
    setWaiting(false);
    setPlaying({ kind: "world" });
  }
  if (waiting && game?.status === "crashed" && waitFrom !== "crashed") setWaiting(false);
  if (waiting && waitFrom === "crashed" && game?.status !== "crashed") setWaitFrom(game?.status);
  // A playtest's play time is over: back to the party, where the fun card waits.
  const pt = session?.playtest;
  const versionDone = playing?.kind === "version" && (pt?.version !== playing.version || pt.stage !== "playing");
  // The world stopped: back to the party, so a later restart never pulls anyone into play unasked.
  const worldGone = playing?.kind === "world" && !running;
  useEffect(() => {
    if (versionDone || worldGone) setPlaying(undefined);
  }, [versionDone, worldGone]);

  const playWorld = useCallback(() => {
    if (running) setPlaying({ kind: "world" });
    else {
      setWaiting(true);
      setWaitFrom(game?.status);
      send({ v, type: "join-world" });
    }
  }, [running, send, game?.status]);
  const api = useMemo<PlayApi>(
    () => ({
      playing: playing?.kind === "world" && !running ? undefined : playing,
      playWorld,
      playVersion: (version, url) => setPlaying({ kind: "version", version, url }),
      exit: () => {
        setPlaying(undefined);
        setWaiting(false);
      },
      onChat,
      askRewind: (n, why) => setRewind({ n, why }),
    }),
    [playing, running, playWorld, onChat],
  );
  return (
    <PlayContext.Provider value={api}>
      {children(api)}
      {rewind && (
        <RewindSheet
          board={board}
          session={session}
          target={rewind.n}
          undo={rewind.why === "undo"}
          allowed={canRewind(board, me, session)}
          onClose={() => setRewind(undefined)}
          onConfirm={() => {
            send({ v, type: "rollback", version: rewind.n, confirm: true });
            setRewind(undefined);
          }}
        />
      )}
    </PlayContext.Provider>
  );
}

/** The rewind confirmation: names the save point, what it undoes (or brings back), and that notes stay. */
function RewindSheet(p: { board: BoardState; session?: Session; target: number; undo: boolean; allowed: boolean; onClose: () => void; onConfirm: () => void }) {
  const versions = p.session?.versions ?? [];
  const to = versions.find((x) => x.n === p.target);
  const { direction, versions: changed } = rewindChanges(versions, p.target);
  const sprintWaiting = !!p.session?.sprint && (p.session.stage === "approval" || p.session.stage === "revising");
  const title = p.undo ? `Undo: back to save point v${p.target}?` : `Rewind to v${p.target}?`;
  return (
    <Sheet open title={title} onClose={p.onClose} testId="rewind-sheet">
      <div className="rewind">
        <p>
          The game goes back to how it was at <strong>v{p.target}</strong>
          {to ? ` (${changeLabel(to)}, ${byName(p.board, to)})` : ""}.
        </p>
        {changed.length > 0 && (
          <>
            <p>{direction === "back" ? "This undoes:" : "This brings back:"}</p>
            <ul className="rewind-changes" aria-label={direction === "back" ? "Undone" : "Brought back"}>
              {changed.map((x) => (
                <li key={x.n}>
                  v{x.n} · {changeLabel(x)} · {byName(p.board, x)}
                </li>
              ))}
            </ul>
          </>
        )}
        <p className="hint">Changes made since the last save point go too. You can come back later: every save point stays.</p>
        {sprintWaiting && <p className="hint">The next sprint waiting for approval is dropped, because it was planned on a later version.</p>}
        <p className="rewind-free">{REWIND_NOTE}</p>
        {!p.allowed && <p className="notice notice-warn">Only the host can rewind, and not while a build, a playtest or a call-out fix runs.</p>}
        <div className="row">
          <button type="button" data-testid="rewind-confirm" disabled={!p.allowed} onClick={p.onConfirm}>
            Yes, rewind
          </button>
          <button type="button" className="secondary" onClick={p.onClose}>
            Cancel
          </button>
        </div>
      </div>
    </Sheet>
  );
}
