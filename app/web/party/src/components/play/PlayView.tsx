// UI-5: the game is the Stage (spec rows 8 and 9). Full-bleed frame plus a
// thin HUD: friends in their colours and who is building now.
import { useEffect, useRef, useState } from "react";
import type { BoardState, PartyGame, Session } from "@buildparty/protocol";
import { initial, seatStyle } from "../ui";
import { sameWorldLink, worldLink } from "../../lib/world";
import { playHref } from "../PlaytestPanel";
import type { PlayTarget } from "./PlayContext";
import "./play.css";

/** Who is building right now: the buddies on a task in progress, by lane owner. */
export function buildingNow(board: BoardState): { name: string; seat?: number; lane: string }[] {
  const out: { name: string; seat?: number; lane: string }[] = [];
  for (const t of board.tasks) {
    if (t.status !== "doing") continue;
    const lane = board.lanes.find((l) => l.id === t.laneId);
    const i = board.members.findIndex((m) => m.id === lane?.ownerId);
    const owner = i < 0 ? undefined : board.members[i];
    const name = owner ? `${owner.name}'s buddy` : "The Director";
    if (!out.some((o) => o.name === name))
      out.push({
        name,
        seat: i < 0 ? undefined : i,
        lane: lane?.name ?? t.title,
      });
  }
  return out;
}

export function WorldHud({ board, me }: { board: BoardState; me?: string }) {
  const building = buildingNow(board);
  return (
    <div className="world-hud" data-testid="world-hud">
      <ul className="hud-friends" aria-label="Friends here">
        {board.members.map((m, i) => (
          <li key={m.id} style={seatStyle(i)} className={m.connected ? undefined : "away"}>
            <span className="seat-avatar small" aria-hidden="true">
              {initial(m.name)}
            </span>
            <span className="hud-name">
              {m.name}
              {m.id === me ? " (you)" : ""}
              {m.connected ? "" : " · away"}
            </span>
          </li>
        ))}
      </ul>
      <p className="hud-building" data-testid="hud-building" aria-live="polite">
        {building.length ? (
          building.map((b, k) => (
            <span key={b.name} style={seatStyle(b.seat)} className="hud-builder">
              {k > 0 ? ", " : ""}
              <span className="hud-dot" aria-hidden="true" />
              {b.name} · {b.lane}
            </span>
          ))
        ) : (
          <span className="hud-idle">Nobody is building right now</span>
        )}
        {building.length > 0 && <span className="hud-idle"> building now</span>}
      </p>
    </div>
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

const clock = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/** The Stage while playing: the world (its link keeps the first ticket, T-24e) or a frozen version. */
export function PlayView({ board, me, session, game, target }: { board: BoardState; me?: string; session?: Session; game?: PartyGame; target: PlayTarget }) {
  const now = useNow();
  // T-24e: keep the first link while only its ticket changes, so the frame is not reloaded every minute.
  const link = useRef("");
  const who = me ? { id: me, name: board.members.find((m) => m.id === me)?.name } : undefined;
  const next = target.kind === "world" && game?.status === "running" ? worldLink(game, window.location, who) : "";
  if (!next || !link.current || !sameWorldLink(link.current, next)) link.current = next;
  const src = target.kind === "version" ? playHref(target.url) : link.current;
  const title = target.kind === "version" ? `Version ${target.version}` : "Game world";
  const pt = session?.playtest;
  return (
    <div className="play-view" data-testid="play-view">
      {src ? (
        // Not sandboxed yet: call-outs and fresh world tickets come from this frame by postMessage, and only
        // T-26d (PR 88) teaches the page to take them from a sandboxed, opaque-origin frame. When it lands,
        // this frame gets its sandbox="allow-scripts allow-pointer-lock" (decision 0065).
        <iframe className="play-frame" src={src} title={title} allow="fullscreen; gamepad" />
      ) : (
        <p className="play-wait">The world is starting…</p>
      )}
      <WorldHud board={board} me={me} />
      {target.kind === "version" && pt?.stage === "playing" && (
        <p className="hud-timer display" data-testid="hud-timer" aria-live="off">
          v{target.version} · {clock(pt.endsAt - now)} left
        </p>
      )}
      {target.kind === "world" && <p className="hud-hint">Something off? Press C or long-press it.</p>}
    </div>
  );
}
