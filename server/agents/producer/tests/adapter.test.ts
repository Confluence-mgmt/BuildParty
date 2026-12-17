// T-14 acceptance: the adapter hands one lane task to the real T-05 harness
// CLI (`harness run --fake`: fake models and checks, $0, no Godot) on a copy
// of games/smoke, and the Board task ends done with status lines.
import { strict as assert } from "node:assert";
import { cpSync, existsSync, mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { boardTaskId, cliHarnessRunner, gateOf, HarnessAdapter, laneAgent } from "../src/adapter.ts";
import { fakeHarness } from "../src/fake.ts";
import { REPO_ROOT } from "../src/model.ts";
import type { PartyPlan } from "../src/producer.ts";
import { FRIENDS, TestLink } from "./helpers.ts";

function onePlan(revision = 1): PartyPlan {
  return {
    version: 1,
    game: "games/smoke",
    gameSoul: ".buildparty/GameSoul.md",
    styleBible: ".buildparty/style-bible.md",
    kit: { slug: "2d-platformer", policy: "vendored", setup: "true" },
    revision,
    lanes: [
      { id: "player", name: "Player and controls", focus: "The hero", ownerId: "m1" },
      { id: "world", name: "World and goal", focus: "The level", ownerId: "director" },
      { id: "art", name: "Art and UI", focus: "The look", ownerId: "director" },
    ],
    tasks: [
      { id: "P-01", laneId: "player", title: "Red sprite", task: "Make the player sprite red so it stands out.", acceptance: ["The player sprite is red"], dependsOn: [] },
      { id: "P-02", laneId: "world", title: "Goal flag", task: "Add a goal flag at the right edge of the level.", acceptance: ["A goal flag is visible"], dependsOn: ["P-01"] },
      { id: "P-03", laneId: "art", title: "Palette", task: "Use the style bible palette for the background.", acceptance: ["The background uses the palette"], dependsOn: ["P-02"] },
    ],
  };
}

function approvedBoard(plan: PartyPlan): TestLink {
  const link = new TestLink(FRIENDS);
  link.must("proposeTasks", {
    lanes: plan.lanes.map((l) => ({ id: l.id, name: l.name })),
    tasks: plan.tasks.map((t) => ({ id: boardTaskId(plan.revision, t.id), laneId: t.laneId, title: t.title, acceptance: t.acceptance, agent: "worker" })),
  });
  link.must("approvePlan", { actorId: "m1" });
  return link;
}

describe("harness adapter", () => {
  it("runs one lane task through the real harness CLI dry run on games/smoke", { timeout: 120_000 }, async () => {
    const tmp = mkdtempSync(join(tmpdir(), "bp-adapter-"));
    const gameDir = join(tmp, "smoke");
    cpSync(join(REPO_ROOT, "games/smoke"), gameDir, { recursive: true });
    const plan = { ...onePlan(), tasks: onePlan().tasks.slice(0, 1) };
    const link = approvedBoard(plan);
    const adapter = new HarnessAdapter(link, { gameDir, outDir: join(tmp, "runs"), runner: cliHarnessRunner({ fake: true }) });
    assert.deepEqual(adapter.queue(plan), ["P-01"]);
    assert.match(link.state.status.find((l) => l.agent === laneAgent("player"))!.text, /1 task queued/);
    await adapter.runAll();
    const r = adapter.results.get("P-01")!;
    assert.equal(r.status, "passed", r.error ?? r.failureReport);
    const task = link.state.tasks.find((t) => t.id === "P-01")!;
    assert.equal(task.status, "done");
    assert.deepEqual(task.gate, { build: "pass", playtest: "pass", reviewer: "pass" });
    const line = link.state.status.find((l) => l.agent === laneAgent("player"))!;
    assert.match(line.text, /Red sprite done/);
    assert.equal(line.pct, 100);
    assert.ok(existsSync(join(tmp, "runs/P-01")) && readdirSync(join(tmp, "runs/P-01")).length > 0, "harness artifacts written");
    assert.ok(!existsSync(join(gameDir, "HARNESS_FAKE.txt")), "a dry run never merges into the game");
  });

  it("refuses to queue an unapproved plan", () => {
    const link = new TestLink(FRIENDS);
    const adapter = new HarnessAdapter(link, { gameDir: "/nowhere", outDir: "/tmp/x", runner: fakeHarness() });
    assert.throws(() => adapter.queue(onePlan()), /not approved/);
  });

  it("a failed gate fails the task and skips the tasks that depend on it", async () => {
    const plan = onePlan(2);
    const link = approvedBoard(plan);
    const runner = fakeHarness({ "r2-P-02": "playtest" });
    const adapter = new HarnessAdapter(link, { gameDir: "/g", outDir: mkdtempSync(join(tmpdir(), "bp-a-")), runner });
    adapter.queue(plan);
    await adapter.runAll();
    assert.deepEqual(runner.calls.map((c) => c.taskId), ["r2-P-01", "r2-P-02"], "P-03 never ran");
    const byId = Object.fromEntries(link.state.tasks.map((t) => [t.id, t]));
    assert.equal(byId["r2-P-01"].status, "done");
    assert.equal(byId["r2-P-02"].status, "failed");
    assert.deepEqual(byId["r2-P-02"].gate, { build: "pass", playtest: "fail", reviewer: "pending" });
    assert.equal(byId["r2-P-03"].status, "todo");
    assert.match(link.state.status.find((l) => l.agent === laneAgent("world"))!.text, /playtest gate failed/);
    assert.match(link.state.status.find((l) => l.agent === laneAgent("art"))!.text, /waiting, P-02 failed/);
    assert.equal(runner.calls[0].task, "Red sprite: Make the player sprite red so it stands out.");
  });

  it("maps harness outcomes to Board gates", () => {
    assert.deepEqual(gateOf({ status: "passed" }), { build: "pass", playtest: "pass", reviewer: "pass" });
    assert.deepEqual(gateOf({ status: "failed", failedGate: "build" }), { build: "fail", playtest: "pending", reviewer: "pending" });
    assert.deepEqual(gateOf({ status: "error" }), { build: "pending", playtest: "pending", reviewer: "pending" });
    assert.deepEqual(
      gateOf({ status: "failed", attempts: [{ gates: [{ gate: "build", ok: true }, { gate: "playtest", ok: true }, { gate: "reviewer", ok: false }, { gate: "merge", ok: false, skipped: true }] }] }),
      { build: "pass", playtest: "pass", reviewer: "fail" },
    );
  });

  it("a harness that crashes is a failed task, not a crashed adapter", async () => {
    const plan = { ...onePlan(), tasks: onePlan().tasks.slice(0, 1) };
    const link = approvedBoard(plan);
    const adapter = new HarnessAdapter(link, {
      gameDir: "/g",
      outDir: mkdtempSync(join(tmpdir(), "bp-a-")),
      runner: async () => {
        throw new Error("spawn failed");
      },
    });
    adapter.queue(plan);
    await adapter.runAll();
    assert.equal(link.state.tasks[0].status, "failed");
    assert.equal(adapter.results.get("P-01")!.error, "spawn failed");
  });
});
