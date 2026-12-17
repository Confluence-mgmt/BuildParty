// Where a call-out goes (T-21): the picked node's bp_id, then its scene or
// script file, then the lane that holds that file on the Board. A lane holds
// a file while one of its tasks has it claimed (packages/board claimPath);
// the router also remembers every claim it has seen, so a lane keeps owning
// its files after its task is done. Nothing found: the Director.
import { DIRECTOR, type BoardState } from "@buildparty/protocol";
import { normalizePath, pathsOverlap } from "@buildparty/board";

/** The lane id the router makes (held by the Director) for call-outs that map to no lane. */
export const DIRECTOR_LANE = { id: "callouts", name: "Call-outs" } as const;

export interface CalloutTarget {
  objectId?: string;
  scene?: string;
  script?: string;
}

export interface Route {
  /** The lane whose agent gets the task; undefined = the Director's call-out lane. */
  laneId?: string;
  /** The lane's owner: a member id, or "director" (an unowned lane, or nothing mapped). */
  ownerId: string;
  /** claim: a live claim on the Board. history: a claim seen before. object: an earlier call-out on the same bp_id. director: nothing mapped. */
  via: "claim" | "history" | "object" | "director";
  /** The file that matched. */
  path?: string;
}

/** `res://kit/a.tscn` and `kit/a.tscn` are the same file; anything outside the game is dropped. */
export function gamePath(p: string | undefined): string | undefined {
  if (!p) return undefined;
  const bare = normalizePath(p.replace(/^res:\/\//, ""));
  if (!bare || bare.startsWith("/") || bare.split("/").includes("..")) return undefined;
  return bare;
}

/**
 * Remembered ownership: file paths claimed by lanes (newest claim wins), and
 * bp_ids already routed to a lane. Survives tasks finishing (claims are
 * released then) and can be saved with the router's file.
 */
export class OwnershipMemory {
  paths = new Map<string, string>(); // path -> laneId
  objects = new Map<string, string>(); // bp_id -> laneId

  claimed(path: string, laneId: string): void {
    const p = gamePath(path);
    if (!p) return;
    this.paths.delete(p); // newest last
    this.paths.set(p, laneId);
  }

  routed(objectId: string | undefined, laneId: string): void {
    if (!objectId) return;
    this.objects.delete(objectId);
    this.objects.set(objectId, laneId);
  }

  toJSON(): { paths: [string, string][]; objects: [string, string][] } {
    return { paths: [...this.paths], objects: [...this.objects] };
  }

  static from(j?: { paths?: [string, string][]; objects?: [string, string][] }): OwnershipMemory {
    const m = new OwnershipMemory();
    for (const [p, l] of j?.paths ?? []) m.paths.set(p, l);
    for (const [o, l] of j?.objects ?? []) m.objects.set(o, l);
    return m;
  }
}

function laneOwner(board: BoardState, laneId: string): string {
  return board.lanes.find((l) => l.id === laneId)?.ownerId ?? DIRECTOR;
}

/**
 * The lane for a call-out: a live claim on the scene (then the script)
 * first, then a remembered claim, then an earlier call-out on the same
 * object, else the Director. The longest matching path wins (a claim on
 * `kit/scenes/Enemy.tscn` beats one on `kit/`).
 */
export function routeCallout(board: BoardState, target: CalloutTarget, memory = new OwnershipMemory()): Route {
  const lanes = new Set(board.lanes.map((l) => l.id));
  const files = [gamePath(target.scene), gamePath(target.script)].filter((p): p is string => !!p);
  const best = (pairs: [string, string][], file: string) =>
    pairs.filter(([held, laneId]) => lanes.has(laneId) && pathsOverlap(held, file)).sort((a, b) => b[0].length - a[0].length)[0];
  for (const file of files) {
    const hit = best(board.claims.map((c) => [c.path, c.laneId]), file);
    if (hit) return { laneId: hit[1], ownerId: laneOwner(board, hit[1]), via: "claim", path: hit[0] };
  }
  for (const file of files) {
    const hit = best([...memory.paths].reverse(), file);
    if (hit) return { laneId: hit[1], ownerId: laneOwner(board, hit[1]), via: "history", path: hit[0] };
  }
  const prior = target.objectId ? memory.objects.get(target.objectId) : undefined;
  if (prior && lanes.has(prior) && prior !== DIRECTOR_LANE.id) return { laneId: prior, ownerId: laneOwner(board, prior), via: "object" };
  return { ownerId: DIRECTOR, via: "director" };
}

/** A readable name for the thing: `enemy_12` is "enemy", `coin_12_5` is "coin", `Slime` is "slime". */
export function thingName(objectId?: string, label?: string): string {
  const raw = (objectId || label || "").trim();
  if (!raw) return "that";
  const words = raw
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .split(/[_\s-]+/)
    .filter((w) => w && !/^\d+$/.test(w))
    .join(" ")
    .toLowerCase()
    .slice(0, 40)
    .trim();
  return words || "that";
}
