import assert from "node:assert/strict";
import { cpSync, existsSync, rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { treeHash } from "../../harness/src/workspace.ts";
import { applyFiles, MergeQueue } from "../src/queue.ts";
import { DirectorResolver } from "../src/director.ts";
import { GameQueues } from "../src/registry.ts";
import { liveReloadTarget } from "../src/adapters.ts";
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

// ---------------------------------------------------------------- review round 1

test("two other lanes moved the files: no Director pair to ask, back to the worker (no lane's merge is overwritten)", async () => {
  const s = setup();
  const asked: string[] = [];
  const director = new DirectorResolver({ ask: async (o) => (asked.push(o), "mine") });
  const q = new MergeQueue({ game: "g", liveDir: s.live, liveVersion: "v0", workDir: join(s.root, "w"), gates: s.gates, live: s.world, director, patchSafe: () => true });
  assert.equal((await q.enqueue(change(s.v0, "v0", "b", "coins", { "scripts/coin.gd": "extends Node\nconst VALUE := 2\n" }, { ownerId: "ben" }))).status, "merged");
  assert.equal((await q.enqueue(change(s.v0, "v0", "c", "hazards", { "scripts/spike.gd": "extends Node\nconst DAMAGE := 3\n" }, { ownerId: "cy" }))).status, "merged");
  const a = await q.enqueue(change(s.v0, "v0", "a", "movement", {
    "scripts/coin.gd": "extends Node\nconst VALUE := 7\n", "scripts/spike.gd": "extends Node\nconst DAMAGE := 7\n",
  }, { ownerId: "ana" }));
  assert.equal(a.status, "rework");
  assert.match((a as Extract<Outcome, { status: "rework" }>).reason, /2 other lanes/);
  assert.deepEqual(asked, []);
  assert.match(read(s.live, "scripts/spike.gd"), /DAMAGE := 3/, "Cy's merge stays");
  assert.match(read(s.live, "scripts/coin.gd"), /VALUE := 2/, "Ben's merge stays");
  s.done();
});

test("a Board claim does not hide that the change's own lane moved the file; a claim's owner is asked", async () => {
  const s = setup();
  const asked: string[] = [];
  const director = new DirectorResolver({ ask: async (o) => (asked.push(o), o === "ana" ? "mine" : "theirs") });
  const claims = [{ path: "scripts/", laneId: "coins", taskId: "b-task" }];
  const q = new MergeQueue({
    game: "g", liveDir: s.live, liveVersion: "v0", workDir: join(s.root, "w"), gates: s.gates, live: s.world, director,
    patchSafe: () => true, claims: () => claims, laneOwner: (l) => (l === "coins" ? "ben" : undefined),
  });
  assert.equal((await q.enqueue(change(s.v0, "v0", "a0", "movement", { "scripts/coin.gd": "extends Node\nconst VALUE := 3\n" }, { ownerId: "ana" }))).status, "merged");
  const a1 = await q.enqueue(change(s.v0, "v0", "a1", "movement", { "scripts/coin.gd": "extends Node\nconst VALUE := 4\n" }, { ownerId: "ana" }));
  assert.equal(a1.status, "rework", "own lane moved it: rework, not the Director");
  assert.deepEqual(asked, []);
  // A file changed outside the queue, held by the coins lane's claim: Ben is asked too.
  const { writeFileSync } = await import("node:fs");
  writeFileSync(join(s.live, "scripts/hud.gd"), "extends Node\nfunc flash():\n\tprint(1)\n");
  const v1 = join(s.root, "v1");
  cpSync(s.v0, v1, { recursive: true });
  const a2 = await q.enqueue(change(v1, "v0", "a2", "movement", { "scripts/hud.gd": "extends Node\nfunc flash():\n\tprint(2)\n" }, { ownerId: "ana" }));
  assert.deepEqual(asked.sort(), ["ana", "ben"]);
  assert.equal(a2.status, "merged", "both picked Ana's version");
  s.done();
});

test("copyLive while a merge is going live waits, and never returns a version that is then undone", async () => {
  const s = setup();
  let release!: (r: { ok: boolean; error?: string }) => void;
  const q = new MergeQueue({
    game: "g", liveDir: s.live, liveVersion: "v0", workDir: join(s.root, "w"), gates: s.gates, patchSafe: () => true,
    live: { apply: () => new Promise((r) => (release = r)) },
  });
  const a = q.enqueue(change(s.v0, "v0", "a", "l1", { "scripts/coin.gd": "extends Node\nconst VALUE := 8\n" }));
  for (let i = 0; i < 200 && !release; i++) await sleep(5);
  assert.ok(release, "the live step started");
  let copied = "";
  const copy = q.copyLive(join(s.root, "copy")).then((v) => (copied = v));
  await sleep(30);
  assert.equal(copied, "", "copyLive waits for the live step");
  release({ ok: false, error: "nope" });
  await copy;
  assert.equal((await a).status, "rejected");
  assert.equal(copied, "v0");
  assert.match(read(join(s.root, "copy"), "scripts/coin.gd"), /VALUE := 1/, "the copy holds the bytes that stayed live");
  s.done();
});

test("a Director case waits aside: the rest of the queue keeps merging; no answer in time sends it back", async () => {
  const s = setup();
  const director = { resolve: () => new Promise<never>(() => {}) };
  const q = new MergeQueue({ game: "g", liveDir: s.live, liveVersion: "v0", workDir: join(s.root, "w"), gates: s.gates, live: s.world, director, patchSafe: () => true, directorTimeoutMs: 300 });
  assert.equal((await q.enqueue(change(s.v0, "v0", "a", "l1", { "scripts/coin.gd": "extends Node\nconst VALUE := 2\n" }))).status, "merged");
  const t0 = Date.now();
  const b = q.enqueue(change(s.v0, "v0", "b", "l2", { "scripts/coin.gd": "extends Node\nconst VALUE := 3\n" }));
  await sleep(20);
  const c = await q.enqueue(change(s.v0, "v0", "c", "l3", { "scripts/spike.gd": "extends Node\nconst DAMAGE := 4\n" }, { kind: "callout" }));
  assert.equal(c.status, "merged");
  assert.ok(Date.now() - t0 < 250, "c did not wait for the Director");
  const ob = await b;
  assert.equal(ob.status, "rework");
  assert.match((ob as Extract<Outcome, { status: "rework" }>).reason, /no answer/);
  s.done();
});

test("a gate that throws fails only its own candidate; a one-off reviewer failure is not cached", async () => {
  const s = setup();
  let throwFor = "b";
  let reviewerFails = 1;
  const inner = s.gates;
  const gates = {
    async run(i: Parameters<typeof inner.run>[0]) {
      if (i.taskId === throwFor) {
        throwFor = "";
        throw new Error("sandbox died");
      }
      if (i.taskId === "d" && reviewerFails-- > 0) {
        return { accepted: false, failedGate: "reviewer" as const, reason: "API timeout", gates: [], screenshots: [], usage: { costUsd: 0, turns: 0 } };
      }
      return inner.run(i);
    },
  };
  let release!: () => void;
  inner.hold = new Promise((r) => (release = r));
  const q = new MergeQueue({ game: "g", liveDir: s.live, liveVersion: "v0", workDir: join(s.root, "w"), gates, live: s.world, patchSafe: () => true });
  const a = q.enqueue(change(s.v0, "v0", "a", "l1", { "x.gd": "extends Node\n" }));
  await sleep(20);
  const b = q.enqueue(change(s.v0, "v0", "b", "l2", { "y.gd": "extends Node\n" }));
  release();
  inner.hold = undefined;
  assert.equal((await a).status, "merged", "the head passed; b's throw is b's");
  assert.equal((await b).status, "rejected");
  const d1 = await q.enqueue(change(s.live, q.liveVersion, "d", "l3", { "z.gd": "extends Node\n" }));
  assert.equal(d1.status, "rejected");
  const d2 = await q.enqueue(change(s.live, q.liveVersion, "d", "l3", { "z.gd": "extends Node\n" }));
  assert.equal(d2.status, "merged", "the reviewer failure was not cached");
  s.done();
});

test("applyFiles checks every path before writing any", () => {
  const s = setup();
  assert.throws(() => applyFiles(s.live, new Map([["ok.gd", Buffer.from("x")], ["a/../../evil", Buffer.from("x")]])), /refusing/);
  assert.throws(() => applyFiles(s.live, new Map([["./a.gd", Buffer.from("x")]])), /refusing/);
  assert.equal(existsSync(join(s.live, "ok.gd")), false);
  symlinkSync(tmp(), join(s.live, "linked"));
  assert.throws(() => applyFiles(s.live, new Map([["linked/x.gd", Buffer.from("x")]])), /symlinked folder/);
  s.done();
});

// ---------------------------------------------------------------- review round 2

test("a change with a path through a symlinked folder is rejected at the door; the head it would stack behind merges", async () => {
  const s = setup();
  symlinkSync(tmp(), join(s.live, "assets"));
  let release!: () => void;
  s.gates.hold = new Promise((r) => (release = r));
  const p0 = s.q.enqueue(change(s.v0, "v0", "t0", "l0", { "scripts/coin.gd": "extends Node\nconst VALUE := 4\n" }));
  await sleep(10);
  const p1 = s.q.enqueue(change(s.v0, "v0", "t1", "l1", { "scripts/spike.gd": "extends Node\nconst DAMAGE := 4\n" }));
  const p2 = s.q.enqueue(change(s.v0, "v0", "t2", "l2", { "assets/x.txt": "evil" }));
  release();
  s.gates.hold = undefined;
  const [o0, o1, o2] = await Promise.all([p0, p1, p2]);
  assert.equal(o0.status, "merged");
  assert.equal(o1.status, "merged");
  assert.equal(o2.status, "rejected");
  assert.match((o2 as Extract<Outcome, { status: "rejected" }>).reason, /symlinked folder: assets/);
  s.done();
});

test("a task re-queued during its Director case supersedes the old change, which never merges", async () => {
  const s = setup();
  let release!: (r: { winner: "change"; reason: string }) => void;
  const director = { resolve: () => new Promise<{ winner: "change"; reason: string }>((r) => (release = r)) };
  const q = new MergeQueue({ game: "g", liveDir: s.live, liveVersion: "v0", workDir: join(s.root, "w"), gates: s.gates, live: s.world, director, patchSafe: () => true });
  assert.equal((await q.enqueue(change(s.v0, "v0", "x", "l1", { "scripts/coin.gd": "extends Node\nconst VALUE := 5\n" }))).status, "merged");
  const old = q.enqueue(change(s.v0, "v0", "y", "l2", { "scripts/coin.gd": "extends Node\nconst VALUE := 6\n" }));
  for (let i = 0; i < 100 && !release; i++) await sleep(5);
  const newer = await q.enqueue(change(s.live, q.liveVersion, "y", "l2", { "scripts/spike.gd": "extends Node\nconst DAMAGE := 6\n" }));
  assert.equal(newer.status, "merged");
  assert.equal((await old).status, "superseded");
  release({ winner: "change", reason: "owners agree" });
  await sleep(30);
  await q.idle();
  assert.match(read(s.live, "scripts/coin.gd"), /VALUE := 5/, "the stale change never landed");
  s.done();
});

test("applyFiles refuses a dangling symlink (it would create a file outside the game)", () => {
  const s = setup();
  const outside = join(tmp(), "outside.txt");
  symlinkSync(outside, join(s.live, "f.txt"));
  assert.throws(() => applyFiles(s.live, new Map([["f.txt", Buffer.from("x")]])), /symlink/);
  assert.equal(existsSync(outside), false);
  s.done();
});

test("a task re-queued while its batch goes live, then the world refuses the batch: the old change is superseded, never merged", async () => {
  const s = setup();
  let calls = 0;
  let refuse!: () => void;
  const held = new Promise<void>((r) => (refuse = r));
  const q = new MergeQueue({
    game: "g", liveDir: s.live, liveVersion: "v0", workDir: join(s.root, "w"), gates: s.gates, patchSafe: () => true,
    live: { apply: async () => (++calls === 2 ? (await held, { ok: false, error: "batch refused" }) : { ok: true }) },
  });
  let release!: () => void;
  s.gates.hold = new Promise((r) => (release = r));
  const p0 = q.enqueue(change(s.v0, "v0", "t0", "l0", { "scripts/hud.gd": "extends Node\nfunc flash():\n\tprint(0)\n" }));
  await sleep(10);
  const p1 = q.enqueue(change(s.v0, "v0", "t1", "l1", { "scripts/spike.gd": "extends Node\nconst DAMAGE := 5\n" }));
  const oldT2 = q.enqueue(change(s.v0, "v0", "t2", "l2", { "scripts/coin.gd": "extends Node\nconst VALUE := 11\n" }));
  release();
  s.gates.hold = undefined;
  while (calls < 2) await sleep(2);
  const newT2 = q.enqueue(change(s.v0, "v0", "t2", "l2", { "scripts/coin.gd": "extends Node\nconst VALUE := 22\n" }));
  refuse();
  const [o0, o1, oOld, oNew] = await Promise.all([p0, p1, oldT2, newT2]);
  assert.equal(o0.status, "merged");
  assert.equal(o1.status, "merged", "retried alone");
  assert.equal(oOld.status, "superseded");
  assert.equal(oNew.status, "merged");
  assert.match(read(s.live, "scripts/coin.gd"), /VALUE := 22/);
  s.done();
});

// ---------------------------------------------------------------- T-20b

test("T-20b: a live adapter that throws synchronously still rolls the folder back and rejects the change", async () => {
  const s = setup();
  let calls = 0;
  const q = new MergeQueue({
    game: "g", liveDir: s.live, liveVersion: "v0", workDir: join(s.root, "w-sync"), gates: s.gates, patchSafe: () => true,
    live: {
      apply: ((() => {
        if (calls++ === 0) throw new Error("adapter blew up before returning a promise");
        return Promise.resolve({ ok: true });
      }) as unknown) as NonNullable<ConstructorParameters<typeof MergeQueue>[0]["live"]>["apply"],
    },
  });
  const a = await q.enqueue(change(s.v0, "v0", "a", "l1", { "scripts/coin.gd": "extends Node\nconst VALUE := 9\n" }));
  assert.equal(a.status, "rejected");
  assert.match((a as Extract<Outcome, { status: "rejected" }>).reason, /adapter blew up/);
  assert.match(read(s.live, "scripts/coin.gd"), /VALUE := 1/, "the rejected change is not left in the live folder");
  assert.equal(q.liveVersion, "v0");
  const b = await q.enqueue(change(s.v0, "v0", "b", "l2", { "scripts/spike.gd": "extends Node\nconst DAMAGE := 9\n" }));
  assert.equal(b.status, "merged");
  assert.match(read(s.live, "scripts/coin.gd"), /VALUE := 1/);
  s.done();
});

test("T-20b: one queue per game: the registry hands out the same queue and refuses a second one on the same folder", async () => {
  const s = setup();
  const queues = new GameQueues();
  const opts = (game: string, dir = s.live) => () => ({ game, liveDir: dir, liveVersion: "v0", workDir: join(s.root, `w-${game}`), gates: s.gates, patchSafe: () => true });
  const q1 = queues.get("g", opts("g"));
  assert.equal(queues.get("g", opts("g")), q1, "same game, same queue");
  assert.throws(() => queues.get("other", opts("other")), /already has a merge queue \(game g\)/);
  // The same folder through a symlink is still the same folder.
  const link = join(s.root, "live-link");
  symlinkSync(s.live, link);
  assert.throws(() => queues.get("alias", opts("alias", link)), /one queue per game folder/);
  queues.drop("g");
  assert.notEqual(queues.get("other", opts("other")), q1, "after drop the folder can get a new queue");
  s.done();
});

test("T-20b: liveReloadTarget for a party with no world: the merge stands (applies on the next start)", async () => {
  let applied = 0;
  const lr = { version: () => undefined, apply: async () => (applied++, { ok: false } as never) };
  const r = await liveReloadTarget(lr, "p1").apply({ gameDir: "/x", version: "v1", changes: [] } as never);
  assert.equal(r.ok, true);
  assert.equal(applied, 0);
});
