import { useId, useState } from "react";
import { PROTOCOL_VERSION, type BoardState, type ClientMessage, type PartyGame, type PartyMode } from "@buildparty/protocol";
import { canSteer, nextPhase } from "../lib/board";
import { WorldPanel } from "./WorldPanel";
import type { WorldsApi } from "../net/worlds";
import { ContinueWorlds } from "./ContinueWorlds";
import { ContentLevelPicker } from "./Safety";
import type { PartyLevelApi } from "../net/safety";
import type { BudgetApi } from "../lib/budget";
import { UsageMeter } from "./UsageMeter";
import { ShareSheet, type RoomCodeControl } from "./ShareSheet";
import { SeatCircles } from "./lobby/SeatCircles";

const v = PROTOCOL_VERSION;
type Send = (msg: ClientMessage) => void;

export function PartyPanel({
  board,
  me,
  send,
  inviteUrl,
  game,
  worlds,
  level,
  budget,
  admin,
  onChat,
  roomCode,
  roomCodeControl,
  noLiveWorld,
}: {
  /** T-38: the party's game is a Roblox game: no live world, so no "Join world". */
  noLiveWorld?: boolean;
  board: BoardState;
  me?: string;
  send: Send;
  inviteUrl?: string;
  game?: PartyGame;
  worlds?: WorldsApi;
  level?: PartyLevelApi;
  /** T-48: the host's "Building this month" meter (host token). */
  budget?: BudgetApi;
  /** T-48: the signed-in account is an admin: the meter also shows dollars. */
  admin?: boolean;
  /** T-43: "Go solo" also opens the buddy chat. */
  onChat?: () => void;
  /** UI-2: the party's 4-letter room code, once the server gave one. */
  roomCode?: string;
  /** UI-2: the host's off/on switch for the room code. */
  roomCodeControl?: RoomCodeControl;
}) {
  const alone = board.members.length === 1 && me === board.party.hostId && (board.party.phase === "lobby" || board.party.phase === "ideate");
  return (
    <div className="party">
      <p className="phase">
        Phase: <strong>{board.party.phase}</strong> · Mode: <strong>{MODE_LABEL[board.party.mode]}</strong>
      </p>
      {inviteUrl && <ShareSheet url={inviteUrl} board={board} code={roomCode} control={roomCodeControl} />}
      <SeatCircles board={board} me={me} onInvite={inviteUrl ? () => inviteFocus() : undefined} />
      {alone && <LoneHost board={board} send={send} onChat={onChat} />}
      <p className="save-stuff">
        <a href="/account">Save my stuff</a> to keep this party on any device.
      </p>
      {!noLiveWorld && <WorldPanel game={game} send={send} who={me ? { id: me, name: board.members.find((m) => m.id === me)?.name } : undefined} />}
      {budget && me === board.party.hostId && <UsageMeter api={budget} admin={admin} />}
      {canSteer(board, me) && <HostControls board={board} me={me!} send={send} />}
      {level && me === board.party.hostId && <ContentLevelPicker api={level} />}
      {worlds && <ContinueWorlds api={worlds} isHost={me === board.party.hostId} />}
      <StatusLines board={board} />
    </div>
  );
}

/** UI-2: an open seat's "Invite" puts the invite card in view (and focuses Copy link). */
function inviteFocus(): void {
  const btn = document.querySelector<HTMLButtonElement>("[data-testid=copy-link]");
  btn?.scrollIntoView?.({ block: "center" });
  btn?.focus();
}

/** T-43: the host is alone: invite friends or go solo. */
function LoneHost({ board, send, onChat }: { board: BoardState; send: Send; onChat?: () => void }) {
  const id = useId();
  const lobby = board.party.phase === "lobby";
  return (
    <section className="empty-state lone-host" aria-labelledby={id}>
      <h2 id={id}>Just you so far</h2>
      <p className="empty">Read out the room code or send the link, or play solo: your buddy is happy to build a game with just you. Friends can still join later.</p>
      {/* UI-2: the host's one start button; with only the host it asks "Play solo?" (spec 4.2). */}
      <button
        type="button"
        className={lobby ? "start-big" : "secondary"}
        data-testid={lobby ? "start-phase" : "talk-solo"}
        onClick={() => {
          if (lobby) send({ v, type: "start-phase", phase: "ideate" });
          onChat?.();
        }}
      >
        {lobby ? "Play solo?" : "Talk to my buddy"}
      </button>
    </section>
  );
}

const MODE_LABEL: Record<PartyMode, string> = {
  everyone: "Everyone pitches",
  leader: "One leader",
  inspire: "Inspire us",
};
const MODE_HINT: Record<PartyMode, string> = {
  everyone: "all pitch, the Director merges, the group votes",
  leader: "one person leads and breaks ties",
  inspire: "the Director offers pitches to pick from",
};

function HostControls({ board, me, send }: { board: BoardState; me: string; send: Send }) {
  const id = useId();
  const isHost = me === board.party.hostId;
  const [picked, setPicked] = useState<PartyMode | undefined>(undefined);
  const mode = picked ?? board.party.mode;
  const friends = board.members;
  const [leader, setLeader] = useState<string>(board.party.leaderId ?? board.party.hostId);
  const modeLocked = board.party.phase !== "lobby" && board.party.phase !== "ideate";
  const next = nextPhase(board.party.phase);
  const openTasks = board.tasks.some((t) => t.status === "todo" || t.status === "doing" || t.status === "review");
  const needsApproval = next === "implement" && !board.party.planApproved;
  const lobbyStart = board.party.phase === "lobby";
  const alone = board.members.length === 1;

  const choose = (m: PartyMode) => {
    if (m === "leader") {
      setPicked("leader");
      return;
    }
    setPicked(undefined);
    send({ v, type: "set-mode", mode: m });
  };

  return (
    <fieldset className="section host" aria-labelledby={id}>
      <legend id={id}>Host controls</legend>
      {isHost && (
        <div className="modes" role="radiogroup" aria-label="Mode">
          {(Object.keys(MODE_LABEL) as PartyMode[]).map((m) => (
            <label key={m} className="mode">
              <input type="radio" name={`${id}-mode`} value={m} checked={mode === m} disabled={modeLocked} onChange={() => choose(m)} />
              <span>
                <strong>{MODE_LABEL[m]}</strong> <small>{MODE_HINT[m]}</small>
              </span>
            </label>
          ))}
          {modeLocked && <p className="hint">The mode is set in the lobby or while ideating.</p>}
          {mode === "leader" && (
            <div className="row">
              <label htmlFor={`${id}-leader`}>Leader</label>
              <select id={`${id}-leader`} value={leader} onChange={(e) => setLeader(e.target.value)} disabled={modeLocked}>
                {friends.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={modeLocked}
                onClick={() => {
                  setPicked(undefined);
                  send({ v, type: "set-mode", mode: "leader", leaderId: leader });
                }}
              >
                Set leader
              </button>
            </div>
          )}
        </div>
      )}
      {/* UI-9: in Play the game is built; "Start ideate" and "Plan approved" read like a way back that resets it. */}
      {board.party.phase !== "play" && (
      <div className="row actions">
        {/* UI-2: in the lobby the host's button says what it means; alone, the "Play solo?" card above stands in for it. */}
        {!(lobbyStart && alone) && (
          <button
            type="button"
            className={lobbyStart ? "start-big" : undefined}
            data-testid="start-phase"
            disabled={needsApproval}
            onClick={() => send({ v, type: "start-phase", phase: next })}
          >
            {lobbyStart ? "Everyone's in, start" : `Start ${next}`}
          </button>
        )}
        {board.party.planApproved ? (
          <button type="button" disabled>
            Plan approved
          </button>
        ) : (
          <button type="button" disabled={!openTasks} onClick={() => send({ v, type: "approve-plan" })}>
            Approve plan
          </button>
        )}
      </div>
      )}
      {needsApproval && <p className="hint">Approve the plan before building starts.</p>}
    </fieldset>
  );
}

function StatusLines({ board }: { board: BoardState }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="section">
      <h2 id={id}>Live status</h2>
      {board.status.length === 0 ? (
        <p className="empty">Agents report here once work starts.</p>
      ) : (
        <ul className="status-lines">
          {board.status.map((s, i) => (
            <li key={s.agent} aria-labelledby={`${id}-s${i}`} className="status-line">
              <span className="agent" id={`${id}-s${i}`}>
                {s.agent}
              </span>
              <span className="text">{s.text}</span>
              <span
                className="bar"
                role="progressbar"
                aria-label={`${s.agent} progress`}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={s.pct}
              >
                <span style={{ width: `${s.pct}%` }} />
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
