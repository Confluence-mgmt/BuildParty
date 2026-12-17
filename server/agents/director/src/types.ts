// Shapes the Director shares with the party server (T-10) and the wiring (T-15).
import type { ActionResult, BoardEvent } from "@buildparty/board";
import type { BoardState, Card } from "@buildparty/protocol";

export type { ActionResult, BoardEvent, BoardState, Card };

/**
 * The room handle for agents, same shape as T-10's `PartyLink`
 * (server/app/src/buddy.ts). `act` runs a named packages/board action as an
 * agent; accepted results are saved and broadcast, and their events come back
 * to the Director through `onBoardEvents` (T-15 dispatches them).
 */
export interface DirectorLink {
  readonly partyId: string;
  /** A copy of the Board. */
  board(): BoardState;
  act(action: string, input: unknown): ActionResult;
}

/** Timers behind an interface so tests can fire them by hand. */
export interface Timers {
  set(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

export const realTimers: Timers = {
  set: (fn, ms) => {
    const t = setTimeout(fn, ms);
    t.unref?.();
    return t;
  },
  clear: (h) => clearTimeout(h as NodeJS.Timeout),
};

/** Where the Director is in the ideate phase. */
export type Stage =
  | "idle" // not ideating (lobby, or another phase)
  | "collect" // everyone: waiting for pitches; leader: waiting for the leader's pitch
  | "review" // leader: the leader accepts or rejects suggestions
  | "vibes" // inspire: voting on the 4 vibe chips
  | "vote" // a group vote on 2 or 3 cards (merged or inspire pitches)
  | "failed" // writing GameSoul.md failed; the host's skip retries
  | "done"; // a winner, GameSoul.md written, party moved to realize

/** What the Director produced when the group picked a game. */
export interface DirectorResult {
  winnerId: string;
  slug: string;
  gameDir: string;
  /** Files written into <gameDir>/.buildparty/. */
  files: string[];
}
