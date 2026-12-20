// Shapes realize together shares with the party server (T-10) and the wiring (T-15).
import type { ActionResult, BoardEvent } from "@buildparty/board";
import type { BoardState } from "@buildparty/protocol";

export type { ActionResult, BoardEvent, BoardState };

/**
 * The room handle realize together needs: the same shape as T-10's
 * `PartyLink` (server/app/src/buddy.ts), with the action name widened to a
 * string so this package does not import the server. `act` runs a named
 * packages/board action (`proposeTasks`, `claimLane`, `approvePlan`,
 * `setTaskStatus`, `pushStatus`...) as an agent; accepted results are saved
 * and broadcast.
 */
export interface RealizeLink {
  readonly partyId: string;
  board(): BoardState;
  /** `buddy-say` to that member: their buddy speaks for the realize step. */
  say(memberId: string, text: string): void;
  act(action: string, input: unknown): ActionResult;
}

/** What the Director (T-13) hands over once the idea is picked. */
export interface IdeateResult {
  /** The winning card's one line (or the Director's merged pitch). */
  pitch: string;
  /** Optional T-06 ideate answers; missing ones take the flow's defaults. */
  genre?: string;
  coreLoop?: string;
  mechanics?: string[];
  tone?: string;
  scope?: string;
  /** The Director's Later list (parked ideas); kept in the realize flow's Later. */
  later?: string[];
  /** T-15b: the Director's GameSoul win condition; realize keeps it instead of regenerating it. */
  winCondition?: string;
  /** T-15b: the Director's "Not this" line; kept when realize settles the same solo/online mode. */
  notThis?: string;
  /** T-15b: whether the Director's GameSoul was for online play (more than one player). */
  online?: boolean;
}

/** How a realize question was settled. */
export type Settled = "votes" | "lock" | "timeout";

/** Structured events for T-15 (and tests); members get plain lines through `say`. */
export type RealizeEvent =
  | { type: "question"; step: string; text: string; options: { id: string; label: string }[]; recommended: string; deadline: number }
  | { type: "answer"; step: string; value: string; label: string; how: Settled; counts: Record<string, number>; defaulted?: string[] }
  | { type: "style-options"; options: { id: string; label: string }[] }
  | { type: "style-frames"; frames: { optionId: string; cardId: string; url: string }[] }
  | { type: "style-bible"; path: string; optionId: string }
  | { type: "lanes"; lanes: { id: string; name: string; ownerId: string }[] }
  | { type: "lane-conflict"; laneId: string; memberId: string; ownerId: string }
  | { type: "lane-orphaned"; laneIds: string[]; memberId: string }
  | { type: "plan"; revision: number; path: string; taskIds: string[] }
  | { type: "approval"; memberId: string; approve: boolean; reason?: string }
  | { type: "plan-approved"; revision: number; by: string }
  | { type: "plan-rejected"; revision: number; reason: string }
  | { type: "queued"; taskIds: string[] }
  | { type: "run"; taskId: string; status: "doing" | "done" | "failed" | "skipped" | "parked"; detail?: string }
  /** T-32b: a friend left; their lanes wait for the host (reassign or keep for later). */
  | { type: "lanes-paused"; laneIds: string[]; memberId: string }
  | { type: "lanes-resumed"; laneIds: string[]; how: "reassign" | "claimed" | "given" }
  | { type: "lanes-kept"; laneIds: string[] }
  /** T-32b: a big job's cost estimate, and the host's answer. */
  | { type: "cost-estimate"; usd: number; tasks: number; askId: string }
  | { type: "cost-approved"; askId: string };
