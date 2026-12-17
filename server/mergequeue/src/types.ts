import type { GateName, GateReport, GateRunner } from "../../harness/src/types.ts";

/** Path relative to the game folder -> its bytes, or null when the file does not exist. */
export type FileMap = Map<string, Buffer | null>;

/** A finished worker change, waiting to go live. */
export interface Change {
  /** The Board task id. One change per task at a time. */
  id: string;
  laneId: string;
  /** Who directs the lane (a member id, or "director"). Asked when this change conflicts. */
  ownerId?: string;
  title: string;
  /** Call-out fixes (T-21) jump ahead of new features. */
  kind: "callout" | "feature";
  acceptance: string[];
  /** The live version the worker started from. */
  baseVersion: string;
  /** New content of every file the change touches (null: deleted). */
  files: FileMap;
  /** The same files as they were in `baseVersion` (null: did not exist). */
  base: FileMap;
  /**
   * The harness's own gate result and the tree hash (workspace.treeHash) it
   * ran on. When the queue's candidate has the same tree, it is reused.
   */
  gated?: { tree: string; report: GateReport };
  /** Set by the Director when it merged this change with a live one. */
  resolvedBy?: string;
}

export type Outcome =
  | { status: "merged"; version: string; batch: string[]; ms: number; cached: GateName[] }
  /** Failed a gate on top of the live version (or could not go live). */
  | { status: "rejected"; reason: string; gate?: GateName; report?: GateReport }
  /** Lost a conflict: the Director (with both owners) kept the other version. */
  | { status: "conflict-lost"; reason: string; winner: string }
  /** Its base moved and it no longer applies: back to its worker with the new base. */
  | { status: "rework"; reason: string; newBase: string; files: string[] }
  /** Replaced by a newer change for the same task. */
  | { status: "superseded"; reason: string };

/** One file that both a queued change and a live change edited since the queued change's base. */
export interface ConflictFile {
  path: string;
  base: Buffer | null;
  /** What is live now. */
  live: Buffer | null;
  /** What the queued change wants. */
  change: Buffer | null;
}

export interface ConflictCase {
  change: Pick<Change, "id" | "laneId" | "ownerId" | "title">;
  /** The live change that last wrote these files (or the lane holding the Board claim). */
  live: { id: string; laneId: string; ownerId?: string; title: string };
  files: ConflictFile[];
}

export type Resolution =
  | { winner: "live" | "change"; reason: string }
  | { merged: Map<string, Buffer | null>; reason: string };

/** The Director's side of a conflict (server/mergequeue/src/director.ts implements one). */
export interface ConflictResolver {
  resolve(c: ConflictCase): Promise<Resolution>;
}

/**
 * Puts a merged tree into the running world (T-20's LiveReload.apply). Runs
 * under the queue's live-folder lock: it must never call the queue's
 * copyLive (that would wait for itself).
 */
export interface LiveTarget {
  apply(req: { gameDir: string; version: string; who: string; task: string; changes: Change[] }): Promise<{ ok: boolean; error?: string; ms?: number; lagging?: number }>;
}

/** A Board claim (packages/protocol Claim). */
export interface Claim {
  path: string;
  laneId: string;
  taskId: string;
  /** Who directs the claiming lane (else MergeQueueOptions.laneOwner is asked). */
  ownerId?: string;
}

export type ItemState = "waiting" | "gating" | "director" | "merging" | "going-live";

export interface QueueItemView {
  taskId: string;
  laneId: string;
  title: string;
  kind: Change["kind"];
  /** 1 = next to merge. */
  position: number;
  state: ItemState;
  /** The gate running for this item right now, when gating. */
  gate?: GateName;
  /** Rough time until it is live. */
  etaMs: number;
  /** In a stacked batch with these tasks. */
  batch?: string[];
}

export interface QueueView {
  game: string;
  liveVersion: string;
  items: QueueItemView[];
  /** Average ms per merge round so far (the ETA unit). */
  avgRoundMs: number;
  merged: number;
  rejected: number;
}

export interface MergeQueueOptions {
  /** The game's slug (for views and versions). */
  game: string;
  /** The live game folder: what is merged and running. The queue is its only writer. */
  liveDir: string;
  /** The version liveDir holds now. */
  liveVersion: string;
  /** Candidate trees and gate outputs go here. */
  workDir: string;
  /** The T-07 gate pipeline (build, playtest, reviewer). */
  gates: GateRunner;
  /** Hot reload (T-20). Without it, merges only update liveDir. */
  live?: LiveTarget;
  /** Conflicts between lanes. Without one, the live version wins and the change is reworked. */
  director?: ConflictResolver;
  /** The Board's path claims (read when a conflict is found). */
  claims?: () => Claim[];
  /** A lane's owner (member id), for claims that don't carry one. */
  laneOwner?: (laneId: string) => string | undefined;
  /** A Director case that takes longer goes back to its worker. Default 15 min. */
  directorTimeoutMs?: number;
  /** Called on every queue change (Board visibility). */
  onView?: (view: QueueView) => void;
  /** Called once per change when it leaves the queue. */
  onOutcome?: (change: Change, outcome: Outcome) => void;
  /** Called after every successful live merge (e.g. call-outs' worldUpdated). */
  onMerged?: (version: string, changes: Change[]) => void;
  /** Patch-safe (no restart) check for batching. Default: T-20's classify on the candidate. */
  patchSafe?: (liveDir: string, candidateDir: string) => boolean;
  /** Most changes merged as one live patch. Default 4. */
  maxBatch?: number;
  /** Most files a change may touch to join a batch. Default 6. */
  smallFiles?: number;
  /** No change is overtaken by more than this many later ones. Default 3. */
  maxOvertaken?: number;
  /** Gate runs at the same time (stacked candidates). Default 2. */
  gateConcurrency?: number;
  /** Version names. Default `${game}-m${n}`. */
  versionName?: (n: number) => string;
  /** First guess for the ETA before any round finished. Default 90 s. */
  roundEstimateMs?: number;
  log?: (line: string) => void;
  now?: () => number;
}
