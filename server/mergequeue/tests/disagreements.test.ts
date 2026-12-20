/**
 * T-51: lane disagreements follow the spec. Owners are asked first; when
 * they disagree the leader (leader mode) or a group vote (everyone mode)
 * decides; on timeout the Director's pick applies and one tap undoes it; the
 * losing version is parked, never deleted. Mocked owners, leader, votes and
 * Director: $0.
 */
import assert from "node:assert/strict";
import { cpSync, rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { MergeQueue } from "../src/queue.ts";
import { DirectorResolver, type ConflictCardView, type DirectorResolverOptions, type OwnerQuestion, type PartyRules } from "../src/director.ts";
import { ParkingLot } from "../src/parking.ts";
import { outcomeLine } from "../src/board.ts";
import type { DecisionRecord, Outcome, OwnerAnswer, Parked, Resolution } from "../src/types.ts";
import { change, FakeGates, FakeWorld, read, sleep, tmp, writeTree } from "./helpers.ts";

const PLAYER = "extends Node\nconst SPEED := 200\n\n\n\nconst HEARTS := 3\nfunc hit():\n\tpass\n";
const GAME = {
  "project.godot": "[application]\nconfig/name=\"q\"\n",
  "scripts/player.gd": PLAYER,
  "scripts/coin.gd": "extends Node\nconst VALUE := 1\n",
};
const speed = (n: number) => PLAYER.replace("200", String(n));
const NAMES: Record<string, string> = { ana: "Ana", ben: "Ben", cy: "Cy", dee: "Dee" };

type Lost = Extract<Outcome, { status: "conflict-lost" }>;

function rig(o: Partial<DirectorResolverOptions> & { answers?: Record<string, OwnerAnswer>; directorTimeoutMs?: number; noMaxDecision?: boolean } = {}) {
  const root = tmp("bp-t51-");
  const live = writeTree(join(root, "live"), GAME);
  const v0 = join(root, "v0");
  cpSync(live, v0, { recursive: true });
  const world = new FakeWorld(["ana", "ben", "cy"]);
  world.start(live, "v0");
  const asked: { owner: string; q: OwnerQuestion }[] = [];
  const cards: ConflictCardView[] = [];
  const notices: string[] = [];
  const history: DecisionRecord[] = [];
  const offers: { owner: string; parked: Parked }[] = [];
  const director = new DirectorResolver({
    ask: async (owner, q) => {
      asked.push({ owner, q });
      return o.answers?.[owner] ?? "mine";
    },
    name: (m) => NAMES[m] ?? m,
    card: (c) => cards.push(structuredClone(c)),
    notice: (t) => notices.push(t),
    history: (r) => history.push(r),
    offerRework: (owner, parked) => offers.push({ owner, parked }),
    ...o,
  });
  const gates = new FakeGates(2);
  // noMaxDecision: the queue's own timeout is not stretched to the resolver's host timeout.
  const resolver = o.noMaxDecision ? { resolve: (c: Parameters<DirectorResolver["resolve"]>[0]) => director.resolve(c), settled: director.settled.bind(director) } : director;
  const q = new MergeQueue({ game: "g", liveDir: live, liveVersion: "v0", workDir: join(root, "work"), gates, live: world, director: resolver, patchSafe: () => true, ...(o.directorTimeoutMs ? { directorTimeoutMs: o.directorTimeoutMs } : {}) });
  // Ana's faster hero is live; Ben (another lane, same base) wants a slower one on the same line.
  const first = () => q.enqueue(change(v0, "v0", "ana-faster", "movement", { "scripts/player.gd": speed(260) }, { ownerId: "ana", title: "Faster hero" }));
  const ben = () => q.enqueue(change(v0, "v0", "ben-slower", "enemies", { "scripts/player.gd": speed(150), "scripts/coin.gd": "extends Node\nconst VALUE := 9\n" }, { ownerId: "ben", title: "Slower hero" }));
  return { root, live, v0, world, gates, q, director, asked, cards, notices, history, offers, first, ben, done: () => rmSync(root, { recursive: true, force: true }) };
}

const leader = (leaderId: string, members = ["ana", "ben", "cy"]): (() => PartyRules) => () => ({ mode: "leader", leaderId, members });
const everyone = (members = ["ana", "ben", "cy"], timeoutMs?: number): (() => PartyRules) => () => ({ mode: "everyone", members, ...(timeoutMs ? { timeoutMs } : {}) });

test("Owners agree: both pick Ben's version, it goes live, and Ana's is parked", async () => {
  const r = rig({ party: leader("cy"), answers: { ana: "theirs", ben: "mine" } });
  try {
    assert.equal((await r.first()).status, "merged");
    const out = await r.ben();
    assert.equal(out.status, "merged");
    assert.match(read(r.live, "scripts/player.gd"), /SPEED := 150/);
    assert.deepEqual(r.asked.map((a) => a.owner).sort(), ["ana", "ben"]);
    const d = r.director.decisions.at(-1)!;
    assert.equal(d.by, "owners");
    assert.equal(d.pick, "change");
    assert.equal(r.director.parking.get(d.undo!)!.taskId, "ana-faster", "the losing (live) version is parked");
    assert.equal(r.director.parking.get(d.undo!)!.files.get("scripts/player.gd")!.toString(), speed(260));
    // The card: plain words, both sides, then decided.
    assert.equal(r.cards[0]!.text, 'Ben wants "Slower hero", Ana wants "Faster hero". Both change scripts/player.gd.');
    assert.equal(r.cards[0]!.stage, "asking-owners");
    assert.equal(r.cards.at(-1)!.stage, "decided");
    assert.equal(r.cards.at(-1)!.decided!.by, "owners");
    assert.equal(r.offers.length, 1);
    assert.equal(r.offers[0]!.owner, "ana", "the losing owner's buddy offers a rework");
  } finally {
    r.done();
  }
});

test("Owners disagree in leader mode: the leader decides", async () => {
  const picks: string[] = [];
  const r = rig({
    party: leader("cy"),
    answers: { ana: "mine", ben: "mine" },
    leaderPick: async (who, q) => {
      picks.push(who);
      assert.deepEqual(q.options.map((o) => o.pick), ["change", "live"]);
      return "change";
    },
  });
  try {
    await r.first();
    const out = await r.ben();
    assert.equal(out.status, "merged", "Cy (the leader) picked Ben's version");
    assert.deepEqual(picks, ["cy"]);
    assert.match(read(r.live, "scripts/player.gd"), /SPEED := 150/);
    const d = r.director.decisions.at(-1)!;
    assert.equal(d.by, "leader");
    assert.equal(d.leaderId, "cy");
    assert.ok(r.cards.some((c) => c.stage === "leader"));
    assert.equal(r.director.parking.get(d.undo!)!.taskId, "ana-faster");
  } finally {
    r.done();
  }
});

test("Owners disagree in leader mode and the leader is an owner: their own answer stands", async () => {
  let leaderAsked = 0;
  const r = rig({ party: leader("ana"), answers: { ana: "mine", ben: "mine" }, leaderPick: async () => (leaderAsked++, "change") });
  try {
    await r.first();
    const out = (await r.ben()) as Lost;
    assert.equal(out.status, "conflict-lost");
    assert.equal(leaderAsked, 0, "not asked twice");
    assert.match(out.reason, /Ana leads/);
    assert.equal(r.director.decisions.at(-1)!.by, "leader");
  } finally {
    r.done();
  }
});

test("Owners disagree in everyone mode: a quick group vote, with a merged third option", async () => {
  const merged = new Map([["scripts/player.gd", Buffer.from(speed(205))]]);
  const r = rig({
    party: everyone(),
    answers: { ana: "mine", ben: "mine" },
    recommender: { recommend: async () => ({ pick: "merged", why: "a bit faster than both", merged }) },
    vote: async (q, voters) => {
      assert.deepEqual(voters, ["ana", "ben", "cy"]);
      assert.deepEqual(q.options.map((o) => o.pick), ["change", "live", "merged"]);
      return { ana: "live", ben: "merged", cy: "merged", mallory: "change" };
    },
  });
  try {
    await r.first();
    const out = await r.ben();
    assert.equal(out.status, "merged");
    assert.match(read(r.live, "scripts/player.gd"), /SPEED := 205/);
    const d = r.director.decisions.at(-1)!;
    assert.equal(d.by, "vote");
    assert.equal(d.pick, "merged");
    assert.deepEqual(d.votes, { ana: "live", ben: "merged", cy: "merged" }, "a non-member's vote does not count");
    assert.equal(d.parked.length, 2, "a merge parks both versions");
    assert.ok(r.asked.every((a) => a.q.mergedOffered && /mix of both/.test(a.q.text)));
    assert.ok(r.cards.some((c) => c.stage === "vote"));
  } finally {
    r.done();
  }
});

test("Everyone mode, tied vote: the Director's pick breaks it", async () => {
  const r = rig({ party: everyone(["ana", "ben"]), answers: { ana: "mine", ben: "mine" }, vote: async () => ({ ana: "live", ben: "change" }) });
  try {
    await r.first();
    const out = (await r.ben()) as Lost;
    assert.equal(out.status, "conflict-lost");
    assert.match(out.reason, /tied/);
    assert.equal(r.director.decisions.at(-1)!.recommended, "live");
  } finally {
    r.done();
  }
});

const timedOutSignals: AbortSignal[] = [];
test("Timeout: nobody decides, the Director's pick applies, is announced, and one tap undoes it", async () => {
  const r = rig({
    party: everyone(["ana", "ben", "cy"], 150),
    // Ben never answers; the vote never ends.
    ask: async (owner, _q, signal) => (owner === "ana" ? "mine" : (timedOutSignals.push(signal!), new Promise<never>(() => {}))),
    vote: () => new Promise<never>(() => {}),
  });
  try {
    await r.first();
    const t0 = Date.now();
    const out = (await r.ben()) as Lost;
    assert.ok(Date.now() - t0 < 5_000);
    assert.equal(out.status, "conflict-lost");
    const d = r.director.decisions.at(-1)!;
    assert.equal(d.by, "timeout");
    assert.equal(d.undoable, true);
    assert.match(r.notices.at(-1)!, /nobody decided[\s\S]*One tap undoes it/);
    assert.ok(timedOutSignals.length > 0 && timedOutSignals.every((s) => s.aborted), "pending questions are told the case closed");
    assert.equal(r.cards.at(-1)!.stage, "timed-out");
    assert.equal(r.cards.at(-1)!.decided!.undoable, true);
    assert.match(read(r.live, "scripts/player.gd"), /SPEED := 260/);
    // One tap: Ben's parked version comes back through the queue.
    const back = await r.director.undo(d.id, (p) => r.q.restore(p));
    assert.equal(back.status, "merged");
    assert.match(read(r.live, "scripts/player.gd"), /SPEED := 150/);
    assert.match(read(r.live, "scripts/coin.gd"), /VALUE := 9/, "the whole parked change comes back");
    assert.equal(r.cards.at(-1)!.stage, "undone");
    // Undoing parks the version it replaces, so even an undo loses nothing.
    const winner = r.director.parking.list().find((p) => p.taskId === "ana-faster")!;
    assert.equal(winner.files.get("scripts/player.gd")!.toString(), speed(260));
    assert.ok(d.undoneAt);
    await assert.rejects(r.director.undo(d.id, (p) => r.q.restore(p)), /already undone/);
  } finally {
    r.done();
  }
});

test("A clean merge with no overlap applies without asking anyone", async () => {
  const r = rig({ party: leader("cy") });
  try {
    await r.first();
    const hearts = await r.q.enqueue(change(r.v0, "v0", "dee-hearts", "ui", { "scripts/player.gd": PLAYER.replace("HEARTS := 3", "HEARTS := 5") }, { ownerId: "dee" }));
    assert.equal(hearts.status, "merged");
    assert.match(read(r.live, "scripts/player.gd"), /SPEED := 260[\s\S]*HEARTS := 5/);
    assert.equal(r.asked.length, 0);
    assert.equal(r.cards.length, 0, "no card for a clean merge");
    assert.equal(r.director.decisions.at(-1)!.by, "clean-merge");
    assert.deepEqual(r.director.decisions.at(-1)!.parked, []);
  } finally {
    r.done();
  }
});

test("The losing change is parked and can be recovered (also after a restart)", async () => {
  const root = tmp("bp-t51-park-");
  try {
    const parking = new ParkingLot(join(root, "parked"));
    const r = rig({ party: leader("ana"), answers: { ana: "mine", ben: "mine" }, parking });
    try {
      await r.first();
      const out = (await r.ben()) as Lost;
      assert.equal(out.status, "conflict-lost");
      assert.equal(r.offers[0]!.owner, "ben");
      assert.equal(r.offers[0]!.parked.id, out.parkedId);
      assert.match(outcomeLine(change(r.v0, "v0", "ben-slower", "enemies", {}), out).text, /^Parked, not lost:/);
      // A restart: the parked version is still there.
      const again = new ParkingLot(join(root, "parked"));
      const p = again.get(out.parkedId)!;
      assert.equal(p.taskId, "ben-slower");
      assert.equal(p.files.get("scripts/player.gd")!.toString(), speed(150));
      assert.equal(p.files.get("scripts/coin.gd")!.toString(), "extends Node\nconst VALUE := 9\n");
      // Ben takes the rework offer: his version comes back as a new change.
      const back = await r.q.restore(r.director.parking.recover(out.parkedId, "rework"), { id: "ben-slower-2" });
      assert.equal(back.status, "merged");
      assert.match(read(r.live, "scripts/player.gd"), /SPEED := 150/);
      assert.equal(r.director.parking.list().length, 1, "nothing is ever removed");
      assert.equal(r.director.parking.get(out.parkedId)!.recovered!.how, "rework");
    } finally {
      r.done();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('The old "live version wins" path is gone: no change is dropped without a decision record and a parked copy', async () => {
  // A resolver that just says "keep live" with no record (the T-23 behaviour) does not drop the change.
  const root = tmp("bp-t51-old-");
  try {
    const live = writeTree(join(root, "live"), GAME);
    const v0 = join(root, "v0");
    cpSync(live, v0, { recursive: true });
    const bare = { resolve: async (): Promise<Resolution> => ({ winner: "live", reason: "the version players already have stays" }) };
    const q = new MergeQueue({ game: "g", liveDir: live, liveVersion: "v0", workDir: join(root, "w"), gates: new FakeGates(1), director: bare, patchSafe: () => true });
    await q.enqueue(change(v0, "v0", "a", "l1", { "scripts/player.gd": speed(260) }, { ownerId: "ana" }));
    const b = await q.enqueue(change(v0, "v0", "b", "l2", { "scripts/player.gd": speed(150) }, { ownerId: "ben" }));
    assert.equal(b.status, "rework", "no record: back to its worker, not lost");
    assert.match((b as { reason: string }).reason, /without recording a decision/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }

  // The real Director, every way a disagreement can end: each lost change has a record and a parked copy.
  const ends: Partial<DirectorResolverOptions>[] = [
    { answers: { ana: "mine", ben: "theirs" } } as never,
    { party: leader("cy"), leaderPick: async () => "live" },
    { party: leader("cy"), leaderPick: async () => undefined },
    { party: everyone(), vote: async () => ({ ana: "live", cy: "live" }) },
    { party: everyone(), vote: async () => ({}) },
    { party: everyone(["ana", "ben"], 100), vote: () => new Promise<never>(() => {}) },
    {},
  ];
  for (const [i, o] of ends.entries()) {
    const r = rig({ answers: { ana: "mine", ben: "mine" }, ...o });
    try {
      await r.first();
      const out = await r.ben();
      assert.equal(out.status, "conflict-lost", `case ${i}`);
      const lost = out as Lost;
      const d = r.director.decisions.find((x) => x.id === lost.decisionId);
      assert.ok(d, `case ${i}: a decision record`);
      assert.ok(d.why.length > 0);
      assert.equal(r.history.at(-1)!.id, d.id, `case ${i}: in the task history`);
      const p = r.director.parking.get(lost.parkedId);
      assert.ok(p, `case ${i}: a parked copy`);
      assert.equal(p.files.get("scripts/player.gd")!.toString(), speed(150));
      assert.doesNotMatch(lost.reason, /the version players already have stays/);
    } finally {
      r.done();
    }
  }
});

test("Both sides pause while a case is open: a later change on the same file waits for the decision", async () => {
  let decide!: (p: "change" | "live") => void;
  const r = rig({ party: leader("cy"), answers: { ana: "mine", ben: "mine" }, leaderPick: () => new Promise((res) => (decide = res)) });
  try {
    await r.first();
    const ben = r.ben();
    for (let i = 0; i < 200 && !decide; i++) await sleep(5);
    assert.ok(decide, "the leader was asked");
    // Ana's lane sends another edit to the same file meanwhile: it must not jump in.
    let anaDone = false;
    const ana2 = r.q.enqueue(change(r.live, r.q.liveVersion, "ana-hearts", "movement", { "scripts/player.gd": speed(260).replace("HEARTS := 3", "HEARTS := 4") }, { ownerId: "ana" })).then((o) => ((anaDone = true), o));
    await sleep(80);
    assert.equal(anaDone, false, "paused behind the open case");
    assert.match(read(r.live, "scripts/player.gd"), /HEARTS := 3/);
    decide("change");
    assert.equal((await ben).status, "merged");
    // Then it goes on: its HEARTS edit merges cleanly with Ben's winning SPEED.
    assert.equal((await ana2).status, "merged");
    assert.match(read(r.live, "scripts/player.gd"), /SPEED := 150[\s\S]*HEARTS := 4/);
  } finally {
    r.done();
  }
});

test("Undo after a third lane edited the same file: rebased, never a blind overwrite; a failed undo can be retried", async () => {
  const r = rig({ party: everyone(["ana", "ben"], 120), answers: { ana: "mine", ben: "mine" }, vote: () => new Promise<never>(() => {}) });
  try {
    await r.first();
    assert.equal((await r.ben()).status, "conflict-lost");
    const d = r.director.decisions.at(-1)!;
    // Cy (a third lane) changes HEARTS in the same file after the decision.
    assert.equal((await r.q.enqueue(change(r.live, r.q.liveVersion, "cy-hearts", "ui", { "scripts/player.gd": speed(260).replace("HEARTS := 3", "HEARTS := 7") }, { ownerId: "cy" }))).status, "merged");
    // Undo: Ben's SPEED comes back and Cy's HEARTS stays (clean merge on the rebase).
    const back = await r.director.undo(d.id, (p) => r.q.restore(p));
    assert.equal(back.status, "merged");
    const player = read(r.live, "scripts/player.gd");
    assert.match(player, /SPEED := 150/);
    assert.match(player, /HEARTS := 7/, "Cy's later change is kept");
  } finally {
    r.done();
  }

  // A restore the queue refuses leaves the decision undoable.
  const r2 = rig({ party: everyone(["ana", "ben"], 120), answers: { ana: "mine", ben: "mine" }, vote: () => new Promise<never>(() => {}) });
  try {
    await r2.first();
    await r2.ben();
    const d = r2.director.decisions.at(-1)!;
    const refused = await r2.director.undo(d.id, async () => ({ status: "rejected", reason: "failed the build gate" }));
    assert.equal(refused.status, "rejected");
    assert.equal(d.undoneAt, undefined);
    assert.notEqual(r2.cards.at(-1)!.stage, "undone");
    assert.match(r2.notices.at(-1)!, /Couldn't undo yet/);
    assert.equal((await r2.director.undo(d.id, (p) => r2.q.restore(p))).status, "merged", "the tap can be retried");
  } finally {
    r2.done();
  }
});

test("A slow Director pick does not eat the friends' time: owners are still asked and decide", async () => {
  const r = rig({
    party: leader("cy"),
    timeoutMs: 400,
    prepMs: 50,
    answers: { ana: "theirs", ben: "mine" },
    recommender: { recommend: () => new Promise<never>(() => {}) },
  });
  try {
    await r.first();
    assert.equal((await r.ben()).status, "merged");
    assert.equal(r.director.decisions.at(-1)!.by, "owners");
    assert.equal(r.director.maxDecisionMs(), 400, "no party timeout: the resolver default");
  } finally {
    r.done();
  }
});

test("Undo is only for the Director's picks, waits for the winner to be live, and the version it parks never overwrites later edits", async () => {
  // A decision by the owners has no undo.
  const r = rig({ answers: { ana: "theirs", ben: "mine" } });
  try {
    await r.first();
    assert.equal((await r.ben()).status, "merged");
    await assert.rejects(r.director.undo(r.director.decisions.at(-1)!.id, (p) => r.q.restore(p)), /has no undo/);
  } finally {
    r.done();
  }

  // Timeout picked Ben's change; undo brings Ana's back; then Dee edits coin.gd (a file of Ben's change
  // that did not clash). Restoring Ben's version (parked by the undo) keeps Dee's edit: a conflict, not an overwrite.
  const r2 = rig({
    party: everyone(["ana", "ben"], 120), answers: { ana: "mine", ben: "mine" }, vote: () => new Promise<never>(() => {}),
    recommender: { recommend: async () => ({ pick: "change", why: "Ben's fix is for a call-out" }) },
  });
  try {
    await r2.first();
    assert.equal((await r2.ben()).status, "merged");
    const d = r2.director.decisions.at(-1)!;
    assert.equal((await r2.director.undo(d.id, (p) => r2.q.restore(p))).status, "merged");
    assert.match(read(r2.live, "scripts/player.gd"), /SPEED := 260/);
    assert.match(read(r2.live, "scripts/coin.gd"), /VALUE := 9/, "Ben's other file stayed");
    assert.equal((await r2.q.enqueue(change(r2.live, r2.q.liveVersion, "dee-coin", "ui", { "scripts/coin.gd": "extends Node\nconst VALUE := 4\n" }, { ownerId: "dee" }))).status, "merged");
    const benAgain = r2.director.parking.list().find((p) => p.taskId === "ben-slower" && p.reason.startsWith("undone"))!;
    const out = await r2.q.restore(benAgain, { id: "ben-again" });
    assert.equal(out.status, "merged", "coin.gd moved: rebased (a clean merge), not overwritten");
    assert.match(read(r2.live, "scripts/coin.gd"), /VALUE := 4/, "Dee's edit stays");
    assert.match(read(r2.live, "scripts/player.gd"), /SPEED := 150/);
  } finally {
    r2.done();
  }

  // Restoring something the game already has is refused (e.g. the decision's winner isn't live yet).
  const r3 = rig({ party: everyone(["ana", "ben"], 120), answers: { ana: "mine", ben: "mine" }, vote: () => new Promise<never>(() => {}) });
  try {
    await r3.first();
    await r3.ben();
    const d = r3.director.decisions.at(-1)!;
    const p = r3.director.parking.get(d.undo!)!;
    const fake = { ...p, files: new Map([["scripts/player.gd", Buffer.from(speed(260))]]) };
    assert.equal((await r3.q.restore(fake)).status, "rejected");
  } finally {
    r3.done();
  }
});

// T-51b: with untilLive, a decision that keeps the waiting change is final only once the queue says it is live.
test("untilLive: history, notice, Undo and rework wait for the kept change; failed and withdrawn decisions say so, and only a failed one offers its own owner a rework", async () => {
  const b = (x: string) => Buffer.from(PLAYER.replace("200", x));
  const kase = (id: string) => ({
    change: { id, laneId: "feel", ownerId: "ben", title: "Slower hero" },
    live: { id: `${id}-live`, laneId: "hero", ownerId: "ana", title: "Faster hero" },
    files: [{ path: "scripts/player.gd", base: b("200"), live: b("260"), change: b("120") }],
  });
  const history: DecisionRecord[] = [];
  const notices: string[] = [];
  const offers: string[] = [];
  const cards: ConflictCardView[] = [];
  const r = new DirectorResolver({
    ask: async () => "either",
    party: () => ({ mode: "everyone", members: ["ana", "ben"], timeoutMs: 60 }),
    vote: async () => ({}),
    recommender: { recommend: async () => ({ pick: "change", why: "it fixes a report" }) },
    untilLive: true,
    timeoutMs: 60,
    card: (v) => cards.push(v),
    history: (x) => history.push({ ...x }),
    notice: (t) => notices.push(t),
    offerRework: (owner, p) => offers.push(`${owner}:${p.title}`),
  });
  // Kept by the Director's pick (nobody minded), then live: announced only now, the loser (Ana) offered a rework.
  const ok = await r.resolve(kase("t1"));
  assert.ok("winner" in ok && ok.winner === "change");
  const id1 = ok.decision!.id;
  assert.deepEqual([history.length, notices.length, offers.length], [0, 0, 0], "nothing final before it is live");
  assert.ok(r.isPending(id1));
  await assert.rejects(r.undo(id1, async () => ({ status: "rejected", reason: "x" })), /once the kept version is live/);
  r.settled(id1, "live", "m1");
  assert.ok(!r.isPending(id1));
  assert.equal(history.length, 1);
  assert.deepEqual(offers, ["ana:Faster hero"]);
  // Kept, then refused by a gate: recorded as failed, Ana's copy marked live, Ben offered the rework.
  const id2 = (await r.resolve(kase("t2"))).decision!.id;
  r.settled(id2, "failed", "failed the build gate");
  const rec = history.at(-1)!;
  assert.ok(rec.failed);
  assert.match(rec.why, /did not go live/);
  assert.equal(rec.undoable, false);
  assert.deepEqual(offers, ["ana:Faster hero", "ben:Slower hero"]);
  assert.ok(r.parking.list().some((p) => p.title === "Faster hero" && p.decisionId === rec.id && p.recovered), "Ana's version was never lost");
  assert.match(notices.at(-1)!, /didn't pass its checks/);
  assert.equal(cards.at(-1)!.decided!.undoable, false);
  // Kept, then withdrawn (replaced, redone or decided again): recorded, no notice of failure, nobody offered a rework.
  const id3 = (await r.resolve(kase("t3"))).decision!.id;
  const n = notices.length;
  r.settled(id3, "withdrawn", "a newer change for the same task replaced it");
  assert.match(history.at(-1)!.why, /set aside before going live/);
  assert.equal(notices.length, n);
  assert.deepEqual(offers, ["ana:Faster hero", "ben:Slower hero"]);
  // Settled twice or unknown: nothing happens.
  r.settled(id3, "live", "m9");
  assert.equal(history.length, 3);
});

test("untilLive with the real queue: a kept change replaced by a newer one for the same task is withdrawn, never announced", async () => {
  let release!: () => void;
  const hold = new Promise<void>((res) => (release = res));
  const until = async (f: () => boolean, what: string) => {
    for (let i = 0; i < 300 && !f(); i++) await sleep(10);
    assert.ok(f(), what);
  };
  const r = rig({
    untilLive: true,
    ask: async () => {
      await hold;
      return "either";
    },
    recommender: { recommend: async () => ({ pick: "change", why: "it fixes a report" }) },
    timeoutMs: 5000,
  });
  try {
    assert.equal((await r.first()).status, "merged");
    const ben = r.ben();
    await until(() => r.cards.length > 0, "the case is open");
    // Ben's task sends a newer change while the case is open (it now only edits the coin).
    const newer = r.q.enqueue(change(r.live, r.q.liveVersion, "ben-slower", "enemies", { "scripts/coin.gd": "extends Node\nconst VALUE := 2\n" }, { ownerId: "ben", title: "Slower hero" }));
    release();
    assert.equal((await ben).status, "superseded");
    assert.equal((await newer).status, "merged");
    await r.q.idle();
    await sleep(50);
    assert.match(read(r.live, "scripts/player.gd"), /260/, "Ana's version is still live");
    const d = r.director.decisions[0]!;
    assert.ok(!r.director.isPending(d.id), "settled");
    assert.ok(d.failed, "withdrawn, not final");
    assert.deepEqual(r.offers, [], "nobody is offered a rework");
    assert.ok(!r.notices.some((n) => /kept "Slower hero"/.test(n)), r.notices.join("\n"));
  } finally {
    r.done();
  }
});

const until = async (f: () => boolean, what: string) => {
  for (let i = 0; i < 300 && !f(); i++) await sleep(10);
  assert.ok(f(), what);
};

test("untilLive with the real queue: the kept change goes live, then the decision is announced and the loser's owner is offered a rework", async () => {
  const r = rig({ untilLive: true, answers: { ana: "theirs", ben: "mine" }, recommender: { recommend: async () => ({ pick: "change", why: "it fixes a report" }) } });
  try {
    assert.equal((await r.first()).status, "merged");
    assert.equal((await r.ben()).status, "merged");
    await r.q.idle();
    await until(() => r.history.length > 0, "the decision is recorded once live");
    assert.match(read(r.live, "scripts/player.gd"), /150/, "Ben's version is live");
    const d = r.director.decisions[0]!;
    assert.ok(!r.director.isPending(d.id));
    assert.ok(!d.failed);
    assert.deepEqual(r.offers.map((x) => `${x.owner}:${x.parked.title}`), ["ana:Faster hero"]);
    assert.ok(r.notices.some((n) => /Slower hero/.test(n)), r.notices.join("\n"));
  } finally {
    r.done();
  }
});

test("untilLive with the real queue: the world refuses the kept change, so it is recorded as failed and its own owner gets the rework", async () => {
  const r = rig({ untilLive: true, answers: { ana: "theirs", ben: "mine" }, recommender: { recommend: async () => ({ pick: "change", why: "it fixes a report" }) } });
  try {
    assert.equal((await r.first()).status, "merged");
    r.world.failNext = 1;
    assert.equal((await r.ben()).status, "rejected");
    await r.q.idle();
    await until(() => r.history.length > 0, "the failure is recorded");
    assert.match(read(r.live, "scripts/player.gd"), /260/, "Ana's version is still live");
    const d = r.director.decisions[0]!;
    assert.ok(!r.director.isPending(d.id));
    assert.ok(d.failed);
    assert.deepEqual(r.offers.map((x) => `${x.owner}:${x.parked.title}`), ["ben:Slower hero"]);
    assert.equal(r.notices.filter((n) => /didn't pass its checks/.test(n)).length, 1);
  } finally {
    r.done();
  }
});

test("untilLive with the real queue: a kept change replaced while it is gating is withdrawn, with no notice and no rework offer", async () => {
  const r = rig({ untilLive: true, answers: { ana: "theirs", ben: "mine" }, recommender: { recommend: async () => ({ pick: "change", why: "it fixes a report" }) } });
  try {
    assert.equal((await r.first()).status, "merged");
    let release!: () => void;
    r.gates.hold = new Promise<void>((res) => (release = res));
    const ben = r.ben();
    await until(() => r.director.decisions.length > 0, "the case is decided");
    await sleep(30);
    const newer = r.q.enqueue(change(r.live, r.q.liveVersion, "ben-slower", "enemies", { "scripts/coin.gd": "extends Node\nconst VALUE := 3\n" }, { ownerId: "ben", title: "Slower hero" }));
    r.gates.hold = undefined;
    release();
    assert.equal((await ben).status, "superseded");
    assert.equal((await newer).status, "merged");
    await r.q.idle();
    await sleep(50);
    const d = r.director.decisions[0]!;
    assert.ok(!r.director.isPending(d.id), "settled");
    assert.ok(d.failed, "withdrawn, not final");
    assert.match(d.why, /set aside before going live/);
    assert.deepEqual(r.offers, []);
    assert.ok(!r.notices.some((n) => /didn't pass its checks|kept "Slower hero"/.test(n)), r.notices.join("\n"));
  } finally {
    r.done();
  }
});

test("untilLive with the real queue: a decision that comes after the queue stopped waiting is withdrawn", async () => {
  let release!: () => void;
  const hold = new Promise<void>((res) => (release = res));
  const r = rig({
    untilLive: true,
    noMaxDecision: true,
    directorTimeoutMs: 80,
    ask: async () => {
      await hold;
      return "either";
    },
    recommender: { recommend: async () => ({ pick: "change", why: "it fixes a report" }) },
    timeoutMs: 5000,
  });
  try {
    assert.equal((await r.first()).status, "merged");
    assert.equal((await r.ben()).status, "rework");
    release();
    await until(() => r.director.decisions.length > 0 && !r.director.isPending(r.director.decisions[0]!.id), "the late decision settles");
    const d = r.director.decisions[0]!;
    assert.ok(d.failed, "withdrawn");
    assert.match(read(r.live, "scripts/player.gd"), /260/, "Ana's version is still live");
    assert.deepEqual(r.offers, [], "the queue already sent the change back; no second offer");
  } finally {
    r.done();
  }
});

test("T-94: a friend's call-out that clashes with the plan's own task is redone on top, nobody is asked", async () => {
  // Live party run 10: "add a big coin" (a call-out) touched files a plan task had just merged; the clash
  // went to the owners, nobody answered, and the request was parked. Both are wanted: redo it on top.
  const r = rig({ party: leader("cy") });
  try {
    assert.equal((await r.first()).status, "merged");
    const out = await r.q.enqueue(change(r.v0, "v0", "t-co_bigcoin", "callouts", { "scripts/player.gd": speed(150) }, { ownerId: "ben", title: "Big coin", kind: "callout" }));
    assert.equal(out.status, "rework", JSON.stringify(out));
    assert.deepEqual(r.asked, [], "no owner was asked");
    assert.equal(r.director.decisions.length, 0, "no decision, nothing parked");
    assert.match(read(r.live, "scripts/player.gd"), /SPEED := 260/, "the plan's change stays live");
    // Two people's asks on the same line are still a disagreement for the owners.
    const r2 = rig({ party: leader("cy"), answers: { ana: "theirs", ben: "mine" } });
    try {
      assert.equal((await r2.first()).status, "merged");
      assert.equal((await r2.ben()).status, "merged", "feature vs feature still goes to the owners");
      assert.equal(r2.asked.length, 2);
    } finally {
      r2.done();
    }
  } finally {
    r.done();
  }
});

test("T-96: a call-out whose files a plan task changed elsewhere merges on top (three-way, gated again), no redo", async () => {
  // Platformer check runs 3 and 7: a plan task changed the level file live, the friend's change touched other
  // lines of it, and the queue sent the change back for a whole new worker run (5-8 min). Separate lines merge.
  const r = rig({ party: leader("cy") });
  try {
    assert.equal((await r.first()).status, "merged");
    const hearts = PLAYER.replace("HEARTS := 3", "HEARTS := 5");
    const before = r.gates.runs.length;
    const out = await r.q.enqueue(change(r.v0, "v0", "t-co_hearts", "callouts", { "scripts/player.gd": hearts }, { ownerId: "ben", title: "More hearts", kind: "callout" }));
    assert.equal(out.status, "merged", JSON.stringify(out));
    const now = read(r.live, "scripts/player.gd");
    assert.match(now, /SPEED := 260/, "the plan's change stays live");
    assert.match(now, /HEARTS := 5/, "the friend's change is live on top");
    assert.ok(r.gates.runs.length > before, "the merged version went through the gates");
    assert.deepEqual(r.asked, [], "no owner was asked");
  } finally {
    r.done();
  }
});

test("T-96: merge on top only for plan-vs-friend files on separate lines; overlap, deleted files and a friend-vs-friend file keep their rules", async () => {
  // Same line as the plan's change: redone, as before.
  const r = rig({ party: leader("cy") });
  try {
    assert.equal((await r.first()).status, "merged");
    const out = await r.q.enqueue(change(r.v0, "v0", "t-co_same", "callouts", { "scripts/player.gd": speed(150) }, { ownerId: "ben", title: "Slower", kind: "callout" }));
    assert.equal(out.status, "rework", "overlapping lines are redone");
    // The friend deletes the file the plan changed: redone.
    const del = await r.q.enqueue(change(r.v0, "v0", "t-co_del", "callouts", { "scripts/player.gd": null }, { ownerId: "ben", title: "Drop player", kind: "callout" }));
    assert.equal(del.status, "rework", "a deleted file is redone");
  } finally {
    r.done();
  }
  // Two moved files: one by the plan, one by another friend's lane. No merge on top: the queue's old rules
  // decide (a redo or a Director case), never a silent merge past the friend-vs-friend file.
  const r2 = rig({ party: leader("cy"), answers: { ana: "theirs", ben: "mine" } });
  try {
    // Ana's own call-out moved player.gd (friend vs friend for Ben), the plan moved coin.gd.
    const ana = await r2.q.enqueue(change(r2.v0, "v0", "t-co_ana", "movement", { "scripts/player.gd": speed(260) }, { ownerId: "ana", title: "Faster", kind: "callout" }));
    assert.equal(ana.status, "merged");
    const plan = await r2.q.enqueue(change(r2.v0, "v0", "P-09", "world", { "scripts/coin.gd": "extends Node\nconst VALUE := 2\n" }, { title: "Plan coin", kind: "feature" }));
    assert.equal(plan.status, "merged");
    const hearts = PLAYER.replace("HEARTS := 3", "HEARTS := 5");
    const out = await r2.q.enqueue(change(r2.v0, "v0", "t-co_two", "callouts", { "scripts/coin.gd": "extends Node\nconst VALUE := 2\n\nconst BIG := true\n", "scripts/player.gd": hearts }, { ownerId: "ben", title: "Two files", kind: "callout" }));
    // Not merged on top silently: the old rules apply (here a redo, since the plan's file is met first).
    assert.ok(out.status === "rework" || r2.director.decisions.length >= 1, JSON.stringify(out));
    assert.match(read(r2.live, "scripts/player.gd"), /SPEED := 260/, "Ana's call-out is not overwritten without a decision");
  } finally {
    r2.done();
  }
});
