import assert from "node:assert/strict";
import type { ActionResult, BoardState } from "../src/index.ts";
import { addCard, createBoard, join, proposeTasks } from "../src/index.ts";

export function ok(r: ActionResult): Extract<ActionResult, { ok: true }> {
  if (!r.ok) assert.fail(`expected ok, got ${r.error.code}: ${r.error.message}`);
  return r;
}

export function err(r: ActionResult, code: string): void {
  assert.equal(r.ok, false, "expected an error");
  if (!r.ok) assert.equal(r.error.code, code, r.error.message);
}

/** Host m1 (Mike) plus friends m2 (Ana) and m3 (Bo). */
export function party(mode: "everyone" | "leader" | "inspire" = "everyone"): BoardState {
  let s = ok(createBoard({ partyId: "p1", host: { id: "m1", name: "Mike" }, budgetUsd: 20, mode })).state;
  s = ok(join(s, { id: "m2", name: "Ana", buddy: { name: "Moss", voice: "warm" } })).state;
  s = ok(join(s, { id: "m3", name: "Bo" })).state;
  return s;
}

export function withPitches(s: BoardState, n = 3): BoardState {
  for (let i = 1; i <= n; i++) {
    s = ok(addCard(s, { authorId: `m${i}`, kind: "pitch", title: `Pitch ${i}`, oneLine: `idea ${i}` })).state;
  }
  return s;
}

export function withPlan(s: BoardState): BoardState {
  return ok(
    proposeTasks(s, {
      lanes: [
        { id: "combat", name: "Combat" },
        { id: "world", name: "World" },
      ],
      tasks: [
        { id: "t1", laneId: "combat", title: "Slime jump", acceptance: ["jumps 2m"], agent: "worker" },
        { id: "t2", laneId: "world", title: "Forest map", acceptance: ["has trees"], agent: "worker" },
      ],
    }),
  ).state;
}
