import assert from "node:assert/strict";
import { cpSync, rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { treeHash } from "../../harness/src/workspace.ts";
import { MergeQueue } from "../src/queue.ts";
import { DirectorResolver } from "../src/director.ts";
import { merge3 } from "../src/merge3.ts";
import { boardLines, outcomeLine } from "../src/board.ts";
import type { Change, Outcome, QueueView } from "../src/types.ts";
import { change, FakeGates, FakeWorld, read, sleep, tmp, writeTree } from "./helpers.ts";

const GAME = {
  "project.godot": "[application]\nconfig/name=\"q\"\n",
  "scripts/player.gd": "extends Node\nconst SPEED := 200\n\n\n\nconst HEARTS := 3\nfunc hit():\n\tpass\n",
  "scripts/coin.gd": "extends Node\nconst VALUE := 1\n",
  "scripts/hud.gd": "extends Node\nfunc flash():\n\tpass\n",
  "scripts/spike.gd": "extends Node\nconst DAMAGE := 1\n",
};

function setup(opts: Partial<ConstructorParameters<typeof MergeQueue>[0]> = {}) {
  const root = tmp();
  const live = writeTree(join(root, "live"), GAME);
  const v0 = join(root, "v0");
  cpSync(live, v0, { recursive: true });
  const gates = new FakeGates(2);
  const world = new FakeWorld(["ana", "ben"]);
  world.start(live, "v0");
  const views: QueueView[] = [];
  const q = new MergeQueue({
    game: "g", liveDir: live, liveVersion: "v0", workDir: join(root, "work"), gates, live: world,
    patchSafe: () => true, onView: (v) => views.push(v), ...opts,
  });
  return { root, live, v0, gates, world, views, q, done: () => rmSync(root, { recursive: true, force: true }) };
}

test("merge3: separate edits merge, same lines clash, identical edits are one", () => {
  const base = "a\nb\nc\nd\ne\n";
  assert.deepEqual(merge3(base, "A\nb\nc\nd\ne\n", "a\nb\nc\nd\nE\n"), { ok: true, text: "A\nb\nc\nd\nE\n" });
  assert.equal(merge3(base, "a\nX\nc\nd\ne\n", "a\nY\nc\nd\ne\n").ok, false);
  assert.equal(merge3(base, "a\nX\nc\nd\ne\n", "a\nb\nY\nd\ne\n").ok, false, "adjacent lines clash");
  assert.deepEqual(merge3(base, "a\nX\nc\nd\ne\n", "a\nX\nc\nd\ne\n"), { ok: true, text: "a\nX\nc\nd\ne\n" });
  assert.deepEqual(merge3(base, base, "z\n" + base), { ok: true, text: "z\n" + base });
  assert.deepEqual(merge3("a\nb\n", "a\nb\nc\n", "0\na\nb\n"), { ok: true, text: "0\na\nb\nc\n" });
  assert.equal(merge3(null, "x", "y").ok, false);
  assert.equal(merge3("x", null, "y").ok, false);
});

test("one change: rebased, gated, merged, live; clients converge; Board lines", async () => {
  const s = setup();
  const c = change(s.v0, "v0", "t1", "coins", { "scripts/coin.gd": "extends Node\nconst VALUE := 2\n" });
  const o = await s.q.enqueue(c);
  assert.equal(o.status, "merged");
  assert.equal(s.q.liveVersion, "g-m1");
  assert.match(read(s.live, "scripts/coin.gd"), /VALUE := 2/);
  assert.deepEqual(s.world.checks.map((x) => x.converged), [true]);
  const gating = s.views.flatMap((v) => v.items).filter((i) => i.state === "gating");
  assert.deepEqual([...new Set(gating.map((i) => i.gate).filter(Boolean))], ["build", "playtest", "reviewer"], "the Board saw each gate");
  const lines = boardLines(s.views.find((v) => v.items.length)!);
  assert.equal(lines[0]!.agent, "merge queue");
  assert.match(lines[1]!.text, /^#1 in the merge queue · /);
  assert.equal(outcomeLine(c, o).text, "Live in version g-m1");
  s.done();
});

test("gate results are reused when the tree is the one the harness gated", async () => {
  const s = setup();
  const c = change(s.v0, "v0", "t1", "coins", { "scripts/coin.gd": "extends Node\nconst VALUE := 2\n" });
  const cand = join(s.root, "cand");
  cpSync(s.v0, cand, { recursive: true });
  cpSync(join(s.root, "v0/scripts/coin.gd"), join(cand, "scripts/coin.gd"));
  const { writeFileSync } = await import("node:fs");
  writeFileSync(join(cand, "scripts/coin.gd"), "extends Node\nconst VALUE := 2\n");
  c.gated = { tree: treeHash(cand), report: { accepted: true, gates: [], screenshots: [], usage: { costUsd: 0, turns: 0 } } };
  const o = await s.q.enqueue(c);
  assert.equal(o.status, "merged");
  assert.deepEqual((o as Extract<Outcome, { status: "merged" }>).cached, ["build", "playtest", "reviewer"]);
  assert.equal(s.gates.runs.length, 0, "no gate ran");
  assert.equal(s.q.counters.gateCacheHits, 1);
  s.done();
});

test("stacked batch: small changes go live as one update; one that fails on top of them is left out", async () => {
  const s = setup();
  let release!: () => void;
  s.gates.hold = new Promise((r) => (release = r));
  const first = s.q.enqueue(change(s.v0, "v0", "a", "coins", { "scripts/coin.gd": "extends Node\nconst VALUE := 5\n" }));
  await sleep(20); // "a" is gating (held): the rest queue up behind it
  const rest = [
    s.q.enqueue(change(s.v0, "v0", "b", "hazards", { "scripts/spike.gd": "extends Node\nconst DAMAGE := 2\n" })),
    s.q.enqueue(change(s.v0, "v0", "c", "ui", { "scripts/hud.gd": "extends Node\nfunc blink():\n\tpass\n" })),
    // fine on v0, broken on top of "c" (flash is renamed there)
    s.q.enqueue(change(s.v0, "v0", "d", "movement", { "scripts/player.gd": GAME["scripts/player.gd"].replace("\tpass", "\tcall flash") })),
    s.q.enqueue(change(s.v0, "v0", "e", "audio", { "scripts/sfx.gd": "extends Node\n" })),
  ];
  release();
  s.gates.hold = undefined;
  const all = [await first, ...(await Promise.all(rest))];
  assert.deepEqual(all.map((o) => o.status), ["merged", "merged", "merged", "rejected", "merged"]);
  const b = all[1] as Extract<Outcome, { status: "merged" }>;
  assert.deepEqual(b.batch, ["b", "c"], "b and c went live together; d failed on top of them, e waited");
  assert.equal((all[3] as Extract<Outcome, { status: "rejected" }>).gate, "build");
  assert.match((all[3] as Extract<Outcome, { status: "rejected" }>).reason, /calls flash/);
  assert.equal(s.world.checks.length, 3, "a, b+c, e: three live updates");
  assert.ok(s.world.checks.every((x) => x.converged));
  assert.equal(s.q.counters.batches, 1);
  s.done();
});

test("call-out fixes jump ahead; no change is overtaken more than maxOvertaken times", async () => {
  const s = setup({ maxBatch: 1, maxOvertaken: 2 });
  let release!: () => void;
  s.gates.hold = new Promise((r) => (release = r));
  const order: string[] = [];
  const watch = (p: Promise<Outcome>, id: string) => p.then((o) => (order.push(id), o));
  const head = watch(s.q.enqueue(change(s.v0, "v0", "f0", "l0", { "a0.gd": "extends Node\n" })), "f0");
  await sleep(20);
  const ps = [
    watch(s.q.enqueue(change(s.v0, "v0", "f1", "l1", { "a1.gd": "extends Node\n" })), "f1"),
    ...[1, 2, 3, 4].map((n) => watch(s.q.enqueue(change(s.v0, "v0", `c${n}`, `l${n + 1}`, { [`c${n}.gd`]: "extends Node\n" }, { kind: "callout" })), `c${n}`)),
  ];
  release();
  s.gates.hold = undefined;
  await Promise.all([head, ...ps]);
  // f1 came before the call-outs: two may pass it, then it goes first.
  assert.deepEqual(order, ["f0", "c1", "c2", "f1", "c3", "c4"]);
  s.done();
});

test("conflicts: another lane's live change goes to the Director; same-lane moves go back to the worker", async () => {
  const s = setup();
  const asked: string[] = [];
  const director = new DirectorResolver({
    ask: async (owner, q) => {
      asked.push(`${owner}: ${q.text}`);
      return owner === "ana" ? "mine" : "theirs";
    },
  });
  const q = new MergeQueue({ game: "g", liveDir: s.live, liveVersion: "v0", workDir: join(s.root, "w2"), gates: s.gates, live: s.world, director, patchSafe: () => true });
  const speed = (n: number) => GAME["scripts/player.gd"].replace("200", String(n));
  // Ana's lane makes the hero faster; Ben's lane (same base) also changes SPEED.
  assert.equal((await q.enqueue(change(s.v0, "v0", "ana-speed", "movement", { "scripts/player.gd": speed(240) }, { ownerId: "ana" }))).status, "merged");
  // A second change from Ana's own lane, made on v0: its base moved under it, so it goes back to the worker.
  const again = await q.enqueue(change(s.v0, "v0", "ana-hearts", "movement", { "scripts/player.gd": GAME["scripts/player.gd"].replace("HEARTS := 3", "HEARTS := 4") }, { ownerId: "ana" }));
  assert.equal(again.status, "rework");
  assert.equal((again as Extract<Outcome, { status: "rework" }>).newBase, "g-m1");
  assert.deepEqual((again as Extract<Outcome, { status: "rework" }>).files, ["scripts/player.gd"]);
  assert.equal(asked.length, 0, "no Director for a lane's own change");
  const ben = await q.enqueue(change(s.v0, "v0", "ben-speed", "coins", { "scripts/player.gd": speed(260) }, { ownerId: "ben" }));
  assert.equal(ben.status, "conflict-lost");
  assert.match(read(s.live, "scripts/player.gd"), /SPEED := 240/);
  assert.equal(asked.length, 2, "both owners were asked");
  assert.match(asked.find((a) => a.startsWith("ben:"))!, /^ben: "ben-speed" and "ana-speed" both change scripts\/player\.gd/);
  assert.match((ben as Extract<Outcome, { status: "conflict-lost" }>).reason, /kept "ana-speed" \(both owners picked it\)/);
  // Compatible edit from a third lane (HEARTS, far from SPEED): merged by the Director, nobody asked.
  const dee = await q.enqueue(change(s.v0, "v0", "dee-hearts", "ui", { "scripts/player.gd": GAME["scripts/player.gd"].replace("HEARTS := 3", "HEARTS := 5") }, { ownerId: "dee" }));
  assert.equal(dee.status, "merged");
  assert.match(read(s.live, "scripts/player.gd"), /SPEED := 240[\s\S]*HEARTS := 5/);
  assert.equal(asked.length, 2);
  assert.match(director.decisions.at(-1)!.resolution.reason, /merged them/);
  assert.ok(s.world.checks.every((x) => x.converged));
  s.done();
});

test("a batch the world can't take is undone and retried one change at a time; a head that can't go live is rejected", async () => {
  const s = setup();
  let release!: () => void;
  s.gates.hold = new Promise((r) => (release = r));
  const a = s.q.enqueue(change(s.v0, "v0", "a", "l1", { "scripts/coin.gd": "extends Node\nconst VALUE := 3\n" }));
  await sleep(20);
  const b = s.q.enqueue(change(s.v0, "v0", "b", "l2", { "scripts/spike.gd": "extends Node\nconst DAMAGE := 3\n" }));
  s.world.failNext = 1;
  release();
  s.gates.hold = undefined;
  // "a" alone first (b arrived while a gated) fails to go live: a is rejected, the folder goes back.
  const [oa, ob] = await Promise.all([a, b]);
  assert.equal(oa.status, "rejected");
  assert.match((oa as Extract<Outcome, { status: "rejected" }>).reason, /^could not go live: the patch did not load/);
  assert.match(read(s.live, "scripts/coin.gd"), /VALUE := 1/, "the live folder went back");
  assert.equal(ob.status, "merged");
  assert.equal(s.q.liveVersion, "g-m2", "version names are never reused, not even a failed one");

  // Now a real batch fails to go live: both retried alone, both merge.
  s.gates.hold = new Promise((r) => (release = r));
  const c = s.q.enqueue(change(s.live, "g-m2", "c", "l1", { "c.gd": "extends Node\n" }));
  await sleep(20);
  const d = s.q.enqueue(change(s.live, "g-m2", "d", "l2", { "d.gd": "extends Node\n" }));
  const e = s.q.enqueue(change(s.live, "g-m2", "e", "l3", { "e.gd": "extends Node\n" }));
  release();
  s.gates.hold = undefined;
  await c;
  s.world.failNext = 1;
  const [od, oe] = await Promise.all([d, e]);
  assert.equal(s.world.failNext, 0, "the batch did fail to go live once");
  assert.equal(od.status, "merged");
  assert.equal(oe.status, "merged");
  assert.notDeepEqual((od as Extract<Outcome, { status: "merged" }>).batch, ["d", "e"], "retried alone");
  assert.ok(s.world.checks.every((x) => x.converged));
  s.done();
});

test("copyLive never sees a half-written merge and returns the version it copied", async () => {
  const s = setup();
  const v = await s.q.copyLive(join(s.root, "copy"));
  assert.equal(v, "v0");
  assert.equal(treeHash(join(s.root, "copy")), treeHash(s.v0));
  s.done();
});

test("a live step that throws rejects the change, rolls the folder back, and the queue keeps going", async () => {
  const s = setup();
  let calls = 0;
  const q = new MergeQueue({
    game: "g", liveDir: s.live, liveVersion: "v0", workDir: join(s.root, "w3"), gates: s.gates, patchSafe: () => true,
    live: { apply: async () => (calls++ === 0 ? Promise.reject(new Error("party not tracked")) : { ok: true }) },
  });
  const a = await q.enqueue(change(s.v0, "v0", "a", "l1", { "scripts/coin.gd": "extends Node\nconst VALUE := 9\n" }));
  assert.equal(a.status, "rejected");
  assert.match((a as Extract<Outcome, { status: "rejected" }>).reason, /party not tracked/);
  assert.match(read(s.live, "scripts/coin.gd"), /VALUE := 1/, "the failed change is not left in the live folder");
  const b = await q.enqueue(change(s.v0, "v0", "b", "l2", { "scripts/spike.gd": "extends Node\nconst DAMAGE := 9\n" }));
  assert.equal(b.status, "merged");
  assert.match(read(s.live, "scripts/coin.gd"), /VALUE := 1/, "and is not sent again with the next one");
  s.done();
});
