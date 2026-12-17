// T-23 acceptance (fast, no Godot): 4 lanes, 12 changes, through the real
// harness (runHarness with fake lead and workers, gates with a real "does it
// still build" rule) into one merge queue and a fake live world.
//   - Ana's and Ben's lanes both change the hero's SPEED line: the Director
//     asks both owners, Ana's version stays, Ben's is not merged.
//   - Cy's saw calls hud `flash`, which Dee's lane renames to `blink` while
//     Cy works: it passes on Cy's base and breaks on top of the live game,
//     so the queue rejects it.
//   - Dee's HEARTS change touches the same file as Ana's lane on other
//     lines: the Director merges them without asking anyone.
// The final live game holds every other change, and after every merge the
// server and every client hold the same tree as the live folder.
// The real-Godot version is tests/godot/lanes.test.ts.
import assert from "node:assert/strict";
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { runHarness } from "../../harness/src/harness.ts";
import { FakeChecks, FakeJudge, FakeLead, FakeWorker, type FakeTools } from "../../harness/src/fake.ts";
import type { HarnessResult } from "../../harness/src/types.ts";
import { harnessSubmit } from "../src/adapters.ts";
import { boardLines } from "../src/board.ts";
import { DirectorResolver } from "../src/director.ts";
import { MergeQueue } from "../src/queue.ts";
import type { Outcome } from "../src/types.ts";
import { FakeGates, FakeWorld, read, tmp, writeTree } from "./helpers.ts";

const GAME = {
  "project.godot": "[application]\nconfig/name=\"lanes\"\n",
  "scripts/player.gd": "extends Node\n\nconst SPEED := 200\n\n\nconst JUMP := -500\n\n\nconst HEARTS := 3\n",
  "scripts/coin.gd": "extends Node\n\nconst VALUE := 1\n\n\nconst SPIN := 1.0\n",
  "scripts/spike.gd": "extends Node\n\nconst DAMAGE := 1\n\n\nconst SPEED_X := 0\n",
  "scripts/saw.gd": "extends Node\nfunc hit():\n\tpass\n",
  "scripts/hud.gd": "extends Node\n\nfunc flash():\n\tpass\n\n\nconst COLOR := \"white\"\n",
};

interface Task {
  id: string;
  title: string;
  kind?: "callout";
  edit: (t: FakeTools) => void;
  /** Finish only once this change is live (so the worker's base is stale on purpose; such tasks come first in their lane). */
  waitFor?: string;
}

const LANES: Record<string, { owner: string; tasks: Task[] }> = {
  movement: {
    owner: "ana",
    tasks: [
      { id: "m1", title: "faster hero", edit: (t) => t.edit("scripts/player.gd", "SPEED := 200", "SPEED := 240") },
      { id: "m2", title: "higher jump", edit: (t) => t.edit("scripts/player.gd", "JUMP := -500", "JUMP := -560") },
      { id: "m3", title: "dash", edit: (t) => t.write("scripts/dash.gd", "extends Node\nconst DASH := 600\n") },
    ],
  },
  coins: {
    owner: "ben",
    tasks: [
      { id: "c2", title: "slower hero near coins", edit: (t) => t.edit("scripts/player.gd", "SPEED := 200", "SPEED := 260"), waitFor: "m1" },
      { id: "c1", title: "coins worth 2", edit: (t) => t.edit("scripts/coin.gd", "VALUE := 1", "VALUE := 2") },
      { id: "c3", title: "coins spin faster", edit: (t) => t.edit("scripts/coin.gd", "SPIN := 1.0", "SPIN := 2.5") },
    ],
  },
  hazards: {
    owner: "cy",
    tasks: [
      { id: "h2", title: "saw flashes the hud", edit: (t) => t.edit("scripts/saw.gd", "\tpass", "\tcall flash"), waitFor: "u1" },
      { id: "h1", title: "spikes hurt more", edit: (t) => t.edit("scripts/spike.gd", "DAMAGE := 1", "DAMAGE := 2") },
      { id: "h3", title: "moving spikes", edit: (t) => t.edit("scripts/spike.gd", "SPEED_X := 0", "SPEED_X := 40") },
    ],
  },
  ui: {
    owner: "dee",
    tasks: [
      { id: "u1", title: "hud blinks instead of flashing", edit: (t) => t.edit("scripts/hud.gd", "func flash", "func blink") },
      { id: "u2", title: "hud color is unreadable", kind: "callout", edit: (t) => t.edit("scripts/hud.gd", "\"white\"", "\"yellow\"") },
      { id: "u3", title: "five hearts", edit: (t) => t.edit("scripts/player.gd", "HEARTS := 3", "HEARTS := 5") },
    ],
  },
};

test("4 lanes, 12 changes: conflicts through the Director, the broken one rejected, the rest live, clients converged after every merge", { timeout: 120_000 }, async () => {
  const root = tmp();
  const live = writeTree(join(root, "live"), GAME);
  const gates = new FakeGates(3);
  const world = new FakeWorld(["ana", "ben", "cy", "dee"]);
  world.start(live, "v0");
  const asked: { owner: string; text: string }[] = [];
  // Ana always wants her own version; Ben is happy to keep Ana's.
  const director = new DirectorResolver({
    ask: async (owner, q) => (asked.push({ owner, text: q.text }), owner === "ana" ? "mine" : "theirs"),
  });
  const live$ = new Map<string, () => void>();
  const liveP = new Map<string, Promise<void>>();
  for (const l of Object.values(LANES)) for (const t of l.tasks) liveP.set(t.id, new Promise((r) => live$.set(t.id, r)));
  const outcomes = new Map<string, Outcome>();
  const lines: string[] = [];
  const queue = new MergeQueue({
    game: "lanes", liveDir: live, liveVersion: "v0", workDir: join(root, "queue"), gates, live: world, director,
    patchSafe: () => true,
    onView: (v) => lines.push(...boardLines(v).map((l) => `${l.agent}: ${l.text}`)),
    onOutcome: (c, o) => {
      outcomes.set(c.id, o);
      if (o.status === "merged") live$.get(c.id)!();
    },
  });

  const t0 = Date.now();
  const results = new Map<string, HarnessResult>();
  await Promise.all(Object.entries(LANES).map(async ([laneId, lane]) => {
    for (const task of lane.tasks) {
      const worker = new FakeWorker([async (tools) => {
        task.edit(tools);
        if (task.waitFor) await liveP.get(task.waitFor);
      }]);
      const r = await runHarness(
        {
          gameDir: live, task: task.title, taskId: task.id, maxAttempts: 3,
          artifactsDir: join(root, "runs", task.id), workRoot: join(root, "copies", task.id),
          submit: harnessSubmit(queue, { taskId: task.id, laneId, ownerId: lane.owner, kind: task.kind ?? "feature", title: task.title }),
        },
        { lead: new FakeLead(), worker, judge: new FakeJudge(), checks: new FakeChecks(), gates },
      );
      results.set(task.id, r);
    }
  }));
  await queue.idle();
  const ms = Date.now() - t0;

  const status = Object.fromEntries([...outcomes].map(([id, o]) => [id, o.status]));
  assert.deepEqual(status, {
    m1: "merged", m2: "merged", m3: "merged",
    c1: "merged", c2: "conflict-lost", c3: "merged",
    h1: "merged", h2: "rejected", h3: "merged",
    u1: "merged", u2: "merged", u3: "merged",
  });
  // The harness saw the same thing.
  for (const [id, r] of results) assert.equal(r.status, id === "c2" || id === "h2" ? "failed" : "passed", `${id}: ${r.error ?? ""}`);
  assert.equal(results.get("h2")!.attempts.at(-1)!.outcome, "queue_rejected");

  // Every non-conflicting change is in the live game; the losing and the broken ones are not.
  const player = read(live, "scripts/player.gd");
  assert.match(player, /SPEED := 240\n/, "Ana's speed won");
  assert.match(player, /JUMP := -560\n/);
  assert.match(player, /HEARTS := 5\n/);
  assert.ok(existsSync(join(live, "scripts/dash.gd")));
  assert.match(read(live, "scripts/coin.gd"), /VALUE := 2\n[\s\S]*SPIN := 2\.5\n/);
  assert.match(read(live, "scripts/spike.gd"), /DAMAGE := 2\n[\s\S]*SPEED_X := 40\n/);
  assert.match(read(live, "scripts/hud.gd"), /func blink\(\):[\s\S]*"yellow"/);
  assert.equal(read(live, "scripts/saw.gd"), GAME["scripts/saw.gd"], "the broken change never landed");

  // The conflict went through the Director, who asked both owners.
  const c2 = outcomes.get("c2") as Extract<Outcome, { status: "conflict-lost" }>;
  assert.equal(c2.winner, "m1");
  assert.match(c2.reason, /the Director kept "faster hero" \(both owners picked it\)/);
  assert.deepEqual(asked.map((a) => a.owner).sort(), ["ana", "ben"]);
  const decided = director.decisions.find((d) => d.change === "c2")!;
  assert.deepEqual(decided.answers, { ben: "theirs", ana: "mine" });
  // T-51: decided by the owners, recorded, and the losing change parked (never dropped).
  assert.equal(decided.by, "owners");
  assert.equal(c2.decisionId, decided.id);
  const parked = director.parking.get(c2.parkedId)!;
  assert.equal(parked.taskId, "c2");
  assert.ok(parked.files.size > 0, "the losing change's files are kept");
  // Every change that left the queue as lost has a decision record and a parked copy.
  for (const [id, o] of outcomes) {
    if (o.status !== "conflict-lost") continue;
    assert.ok(director.decisions.some((d) => d.id === o.decisionId && d.change === id), `${id}: decision record`);
    assert.ok(director.parking.get(o.parkedId), `${id}: parked`);
  }

  // The broken change was rejected at the build gate on top of the live game.
  const h2 = outcomes.get("h2") as Extract<Outcome, { status: "rejected" }>;
  assert.equal(h2.gate, "build");
  assert.match(h2.reason, /saw\.gd: calls flash but no script defines it/);

  // Clients converged after every merge.
  assert.ok(world.checks.length >= 1);
  for (const c of world.checks) assert.ok(c.converged, `not converged after ${c.version} (${c.changes.join(", ")})`);
  const mergedIds = world.checks.flatMap((c) => c.changes).sort();
  assert.deepEqual(mergedIds, ["c1", "c3", "h1", "h3", "m1", "m2", "m3", "u1", "u2", "u3"]);
  assert.equal(world.server, world.clients.ana);

  // The Board showed positions and gates.
  assert.ok(lines.some((l) => /^queue:\w+: #\d+ in the merge queue · checking: (build|playtest|reviewer) gate/.test(l)));
  assert.ok(lines.some((l) => /^merge queue: Live version lanes-m\d+ · /.test(l)));

  const c = queue.counters;
  console.log(`SIM 4 lanes: ${c.merged} merged, ${c.rejected} not merged in ${world.checks.length} live updates (${c.batches} batches), ` +
    `${c.gateRuns} gate runs, ${c.gateCacheHits} cache hits, ${c.conflicts} Director cases, ${ms} ms`);
  rmSync(root, { recursive: true, force: true });
});

test("harness: a change whose base moved in its own lane is redone on the new base and then merges", { timeout: 60_000 }, async () => {
  const root = tmp();
  const live = writeTree(join(root, "live"), GAME);
  const gates = new FakeGates(2);
  const queue = new MergeQueue({ game: "g", liveDir: live, liveVersion: "v0", workDir: join(root, "q"), gates, patchSafe: () => true });
  let firstLive!: () => void;
  const firstIsLive = new Promise<void>((r) => (firstLive = r));
  const run = (id: string, steps: ConstructorParameters<typeof FakeWorker>[0]) =>
    runHarness(
      { gameDir: live, task: id, taskId: id, artifactsDir: join(root, "runs", id), workRoot: join(root, "copies", id), submit: harnessSubmit(queue, { taskId: id, laneId: "movement", kind: "feature" }) },
      { lead: new FakeLead(), worker: new FakeWorker(steps), judge: new FakeJudge(), checks: new FakeChecks(), gates },
    );
  const [a, b] = await Promise.all([
    run("a", [(t) => t.edit("scripts/player.gd", "SPEED := 200", "SPEED := 220")]).then((r) => (firstLive(), r)),
    // Same lane, same file, made on v0; finishes after "a" is live.
    run("b", [async (t) => {
      t.edit("scripts/player.gd", "HEARTS := 3", "HEARTS := 4");
      await firstIsLive;
    }, (t) => t.edit("scripts/player.gd", "HEARTS := 3", "HEARTS := 4")]),
  ]);
  assert.equal(a.status, "passed");
  assert.equal(b.status, "passed", b.error);
  assert.deepEqual(b.attempts.map((x) => x.outcome), ["queue_rework", "passed"]);
  assert.match(b.attempts[0]!.feedback ?? "", /live game moved on \(scripts\/player\.gd changed in g-m1\)/);
  assert.match(read(live, "scripts/player.gd"), /SPEED := 220\n[\s\S]*HEARTS := 4\n/);
  rmSync(root, { recursive: true, force: true });
});
