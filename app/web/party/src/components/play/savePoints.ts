// UI-5: save points (spec 1.8, row 8) from the session's version history (T-16).
import type { BoardState, Session } from "@buildparty/protocol";
import type { SavePoint } from "../ui";
import { seatIndexOf } from "../../lib/seatColour";
import { partyServerUrl } from "../../net/config";

export type Version = NonNullable<Session["versions"]>[number];

/** "just now", "8 min ago", "2 h ago", "3 days ago". */
export function ago(at: number, now = Date.now()): string {
  const min = Math.floor(Math.max(0, now - at) / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.floor(h / 24);
  return `${d} day${d === 1 ? "" : "s"} ago`;
}

/** What a version changed, in plain words (the server's `what`; older saves have none). */
export function changeLabel(v: Version): string {
  if (v.what) return v.what;
  return v.n === 1 ? "First version" : "Played again";
}

/** Who froze it; agents and unknown ids read "The group". */
export function byName(board: BoardState, v: Version): string {
  return board.members.find((m) => m.id === v.by)?.name ?? "The group";
}

/** The SavePointTimeline rows, in the freezer's colour. */
export function savePoints(board: BoardState, versions: Version[], now = Date.now()): SavePoint[] {
  return versions.map((v) => ({
    version: v.n,
    // T-16's average fun stays visible: it helps pick a save point to go back to.
    label: v.avgFun !== undefined ? `${changeLabel(v)} · fun ${v.avgFun.toFixed(1)} of 5` : changeLabel(v),
    by: byName(board, v),
    seatIndex: seatIndexOf(board, v.by),
    ago: ago(v.at, now),
    // T-16: every version keeps its own play link (a path on the party server).
    href: new URL(v.playUrl, `${partyServerUrl()}/`).href,
  }));
}

/** The version the game's files are on now. */
export const currentVersion = (versions: Version[] | undefined) => versions?.find((v) => v.current)?.n;

/**
 * What a rewind to `target` changes: going back undoes the save points after
 * it (up to the current one); going forward brings later ones back.
 */
export function rewindChanges(versions: Version[], target: number): { direction: "back" | "forward" | "same"; versions: Version[] } {
  const cur = currentVersion(versions) ?? Math.max(0, ...versions.map((v) => v.n));
  if (target === cur) return { direction: "same", versions: [] };
  if (target < cur) return { direction: "back", versions: versions.filter((v) => v.n > target && v.n <= cur) };
  return { direction: "forward", versions: versions.filter((v) => v.n > cur && v.n <= target) };
}

/**
 * Whether the server would take a rollback now (server/app/src/agents.ts:
 * host only, no build or playtest running, no plan being built).
 */
export function canRewind(board: BoardState, me: string | undefined, session: Session | undefined): boolean {
  if (!me || me !== board.party.hostId || !session?.versions?.length) return false;
  if (["approved", "building", "revising"].includes(session.stage) || session.build?.status === "running") return false;
  // The server also waits while a call-out fix is running (one writer per game folder): its task is in progress.
  if (session.callouts?.some((c) => c.status === "open" && board.tasks.find((t) => t.id === c.taskId)?.status === "doing")) return false;
  return !["playing", "feedback", "proposing"].includes(session.playtest?.stage ?? "");
}

/**
 * UI-5: "Rewinding is free and keeps everyone's notes" (spec section 5) is
 * true: a rollback is a git commit, runs no model and uses no building
 * (server/agents/feedback/src/playtest.ts rollback), and notes are kept
 * outside the game's repo (store.ts). Tested in server/agents/feedback.
 */
export const REWIND_NOTE = "Rewinding is free and keeps everyone's notes.";
