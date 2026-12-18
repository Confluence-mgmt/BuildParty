// A party on the real packages/board logic behind a RealizeLink that records
// every action and every line said, plus a fake clock.
import { strict as assert } from "node:assert";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as board from "@buildparty/board";
import type { ActionResult, BoardEvent } from "@buildparty/board";
import type { BoardState, PartyMode } from "@buildparty/protocol";
import { fakeHarness } from "../src/fake.ts";
import type { PartyPlan } from "../src/producer.ts";
import { RealizeSession, type RealizeOptions } from "../src/realize.ts";
import type { RealizeLink } from "../src/types.ts";

const ACTIONS: Record<string, (s: BoardState, i: any) => ActionResult> = {
  join: board.join,
  addCard: board.addCard,
  leave: board.leave,
  setConnected: board.setConnected,
  claimLane: board.claimLane,
  releaseLane: board.releaseLane,
  proposeTasks: board.proposeTasks,
  approvePlan: board.approvePlan,
  // UI-4 ready-check
  setReady: board.setReady,
  lockPlan: board.lockPlan,
  setTaskStatus: board.setTaskStatus,
  pushStatus: board.pushStatus,
  setMode: board.setMode,
  startPhase: board.startPhase,
};

export interface Said {
  memberId: string;
  text: string;
}

export class TestLink implements RealizeLink {
  readonly partyId = "p1";
  state: BoardState;
  said: Said[] = [];
  acts: { action: string; ok: boolean; events: BoardEvent[] }[] = [];

  constructor(members: { id: string; name: string }[], mode: PartyMode = "everyone", leaderId?: string) {
    let r = board.createBoard({ partyId: "p1", host: members[0], budgetUsd: 5 });
    for (const m of members.slice(1)) r = must(board.join(must(r).state, m));
    this.state = must(r).state;
    const host = members[0].id;
    if (mode !== "everyone") this.must("setMode", { actorId: host, mode, ...(mode === "leader" ? { leaderId } : {}) });
    this.must("startPhase", { actorId: host, phase: "ideate" });
    this.must("startPhase", { actorId: host, phase: "realize" });
  }

  board(): BoardState {
    return structuredClone(this.state);
  }

  say(memberId: string, text: string): void {
    this.said.push({ memberId, text });
  }

  act(action: string, input: unknown): ActionResult {
    const fn = ACTIONS[action];
    if (!fn) throw new Error(`unknown action ${action}`);
    const r = fn(this.state, input);
    this.acts.push({ action, ok: r.ok, events: r.ok ? r.events : [] });
    if (r.ok) this.state = r.state;
    return r;
  }

  must(action: string, input: unknown): BoardEvent[] {
    const r = this.act(action, input);
    if (!r.ok) throw new Error(`${action}: ${r.error.code} ${r.error.message}`);
    return r.events;
  }

  linesFor(memberId: string): string[] {
    return this.said.filter((s) => s.memberId === memberId).map((s) => s.text);
  }

  last(memberId: string): string {
    return this.linesFor(memberId).at(-1) ?? "";
  }

  owner(laneId: string): string | undefined {
    return this.state.lanes.find((l) => l.id === laneId)?.ownerId;
  }
}

export function must(r: ActionResult): Extract<ActionResult, { ok: true }> {
  if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  return r;
}

export const FRIENDS = [
  { id: "m1", name: "Mike" },
  { id: "m2", name: "Ana" },
  { id: "m3", name: "Raj" },
];

export const IDEA = { pitch: "A cozy game where you grow glowing mushrooms to light up a dark cave" };

export class Clock {
  t = 1_000_000;
  now = () => this.t;
  advance(ms: number) {
    this.t += ms;
  }
}

export function newSession(link: TestLink, extra: Partial<RealizeOptions> = {}) {
  const gameDir = mkdtempSync(join(tmpdir(), "bp-realize-"));
  const clock = new Clock();
  const runner = fakeHarness();
  const s = new RealizeSession({
    link,
    gameDir,
    game: "games/glow-caves",
    ideate: IDEA,
    now: clock.now,
    timeoutMs: 30_000,
    harness: { runner, outDir: join(gameDir, "runs") },
    ...extra,
  });
  return { s, gameDir, clock, runner };
}

/** Everyone votes the same answer on every question until the plan is up. */
export async function allVote(s: RealizeSession, link: TestLink, answer = "ok"): Promise<void> {
  let guard = 0;
  while (s.current() && guard++ < 20) {
    for (const m of link.state.members) if (s.current()) await s.vote(m.id, answer);
  }
}

/** The acceptance end state: style bible, lanes with owners, an approved plan.json, runs queued with status lines. */
export function assertEnd(link: TestLink, s: RealizeSession, gameDir: string): PartyPlan {
  const dir = join(gameDir, ".buildparty");
  assert.ok(existsSync(join(dir, "style-bible.md")), "style-bible.md written");
  assert.ok(existsSync(join(dir, "GameSoul.md")), "GameSoul.md written");
  const plan = JSON.parse(readFileSync(join(dir, "plan.json"), "utf8")) as PartyPlan;
  assert.ok(link.state.party.planApproved, "Board plan approved");
  assert.equal(s.stage, "approved");
  assert.ok(plan.lanes.length >= 3 && plan.lanes.length <= 6, "3 to 6 lanes");
  for (const l of plan.lanes) {
    assert.ok(l.ownerId, `lane ${l.id} has an owner`);
    assert.equal(link.owner(l.id), l.ownerId, `plan.json owner of ${l.id} matches the Board`);
  }
  for (const t of plan.tasks) assert.ok(plan.lanes.some((l) => l.id === t.laneId), `${t.id} is in a lane`);
  const queued = s.events.find((e) => e.type === "queued");
  assert.ok(queued && queued.type === "queued" && queued.taskIds.length === plan.tasks.length, "every task queued");
  const laneLines = link.state.status.filter((l) => l.agent.startsWith("lane:"));
  assert.ok(laneLines.length >= 1 && laneLines.every((l) => /queued/.test(l.text)), "a queued status line per lane");
  return plan;
}
