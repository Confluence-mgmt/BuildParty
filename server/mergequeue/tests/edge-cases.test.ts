/**
 * T-51c: the gaps the spot-check of PR 77 found
 * (build-process/spot-checks/pr77-pr86.md, gaps 1-3, 6, probes P2 and P4),
 * plus T-51b follow-up 6. Mocked owners, leader, votes and Director: $0.
 *
 *   - Nobody voting, a tied vote and "nobody minded" are the Director's pick:
 *     `by: director`, undoable, and Undo brings back the other version.
 *   - A side with no owner is not consent: the leader or a vote decides.
 *   - A restart keeps open cases (with the time left) and undoable decisions.
 *   - A corrupt parking file is moved aside, never a crash.
 *   - A decision that comes after the queue gave up offers nothing.
 */
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { MergeQueue } from "../src/queue.ts";
import { DirectorResolver, type CaseEvent, type ConflictCardView, type DirectorResolverOptions, type PartyRules } from "../src/director.ts";
import { ParkingLot } from "../src/parking.ts";
import type { ConflictCase, DecisionRecord, Outcome, OwnerAnswer, Parked } from "../src/types.ts";
import { change, FakeGates, FakeWorld, read, sleep, tmp, writeTree } from "./helpers.ts";

const PLAYER = "extends Node\nconst SPEED := 200\n\n\n\nconst HEARTS := 3\nfunc hit():\n\tpass\n";
const GAME = { "project.godot": "[application]\nconfig/name=\"q\"\n", "scripts/player.gd": PLAYER, "scripts/coin.gd": "extends Node\nconst VALUE := 1\n" };
const speed = (n: number) => PLAYER.replace("200", String(n));
type Lost = Extract<Outcome, { status: "conflict-lost" }>;
const until = async (f: () => boolean, what: string, ms = 3000) => {
  for (let t = 0; t < ms && !f(); t += 10) await sleep(10);
  assert.ok(f(), what);
};

interface RigOpts extends Partial<DirectorResolverOptions> {
  answers?: Record<string, OwnerAnswer>;
  directorTimeoutMs?: number;
  /** The queue's own timeout is not stretched to the resolver's (it gives up first). */
  shortQueue?: boolean;
  claims?: { laneId: string; taskId: string; path: string; ownerId?: string }[];
}

function rig(o: RigOpts = {}) {
  const root = tmp("bp-t51c-");
  const live = writeTree(join(root, "live"), GAME);
  const v0 = join(root, "v0");
  cpSync(live, v0, { recursive: true });
  const world = new FakeWorld(["ana", "ben", "cy"]);
  world.start(live, "v0");
  const asked: string[] = [];
  const cards: ConflictCardView[] = [];
  const notices: string[] = [];
  const history: DecisionRecord[] = [];
  const offers: { owner: string; parked: Parked; decision: string }[] = [];
  const journal: CaseEvent[] = [];
  const director = new DirectorResolver({
    ask: async (owner) => {
      asked.push(owner);
      return o.answers?.[owner] ?? "mine";
    },
    card: (c) => cards.push(structuredClone(c)),
    notice: (t) => notices.push(t),
    history: (r) => history.push({ ...r }),
    offerRework: (owner, parked, r) => offers.push({ owner, parked, decision: r.id }),
    journal: (e) => journal.push(structuredClone(e)),
    ...o,
  });
  const resolver = o.shortQueue
    ? { resolve: (c: ConflictCase, s?: AbortSignal) => director.resolve(c, s), settled: director.settled.bind(director) }
    : director;
  const q = new MergeQueue({
    game: "g", liveDir: live, liveVersion: "v0", workDir: join(root, "work"), gates: new FakeGates(2), live: world, director: resolver, patchSafe: () => true,
    ...(o.directorTimeoutMs ? { directorTimeoutMs: o.directorTimeoutMs } : {}),
    ...(o.claims ? { claims: () => o.claims! } : {}),
  });
  const first = () => q.enqueue(change(v0, "v0", "ana-faster", "movement", { "scripts/player.gd": speed(260) }, { ownerId: "ana", title: "Faster hero" }));
  const ben = () => q.enqueue(change(v0, "v0", "ben-slower", "enemies", { "scripts/player.gd": speed(150), "scripts/coin.gd": "extends Node\nconst VALUE := 9\n" }, { ownerId: "ben", title: "Slower hero" }));
  return { root, live, v0, q, director, asked, cards, notices, history, offers, journal, first, ben, done: () => rmSync(root, { recursive: true, force: true }) };
}

const everyone = (members = ["ana", "ben", "cy"], timeoutMs?: number): (() => PartyRules) => () => ({ mode: "everyone", members, ...(timeoutMs ? { timeoutMs } : {}) });
const leader = (leaderId: string, members = ["ana", "ben", "cy"]): (() => PartyRules) => () => ({ mode: "leader", leaderId, members });

/** Each default pick: recorded as the Director's, undoable, and one tap brings Ben's version back. */
async function directorPickIsUndoable(o: RigOpts, why: RegExp) {
  const r = rig(o);
  try {
    assert.equal((await r.first()).status, "merged");
    const out = (await r.ben()) as Lost;
    assert.equal(out.status, "conflict-lost");
    const d = r.director.decisions.at(-1)!;
    assert.equal(d.by, "director");
    assert.equal(d.undoable, true);
    assert.match(d.why, why);
    assert.match(d.why, /Director's pick/);
    assert.match(r.notices.at(-1)!, /One tap undoes it/);
    assert.equal(r.cards.at(-1)!.decided!.undoable, true);
    assert.match(read(r.live, "scripts/player.gd"), /SPEED := 260/);
    const back = await r.director.undo(d.id, (p) => r.q.restore(p));
    assert.equal(back.status, "merged");
    assert.match(read(r.live, "scripts/player.gd"), /SPEED := 150/);
    assert.equal(r.cards.at(-1)!.stage, "undone");
  } finally {
    r.done();
  }
}

test("P2: nobody votes, so the Director's pick applies: by director, undoable, and Undo brings back the other version", async () => {
  await directorPickIsUndoable({ party: everyone(), answers: { ana: "mine", ben: "mine" }, vote: async () => ({}) }, /nobody voted/);
});

test("A tied vote is the Director's pick too: by director, undoable", async () => {
  await directorPickIsUndoable({ party: everyone(["ana", "ben"]), answers: { ana: "mine", ben: "mine" }, vote: async () => ({ ana: "live", ben: "change" }) }, /tied/);
});

test('"Neither owner minded" is the Director\'s pick: by director, undoable', async () => {
  await directorPickIsUndoable({ party: everyone(), answers: { ana: "either", ben: "either" } }, /neither owner minded/);
});

// ---------------------------------------------------------------- ownerless side

/** Live has Ana's SPEED 260 from a lane that only holds a Board claim with no owner; Ben says "mine". */
function ownerless(o: RigOpts) {
  const r = rig({ claims: [{ laneId: "movement", taskId: "t-hero", path: "scripts/player.gd" }], ...o });
  writeFileSync(join(r.live, "scripts/player.gd"), speed(260));
  return r;
}

test("An ownerless side (a Board-claim lane with no laneOwner) is not consent: in leader mode the leader decides", async () => {
  const picks: string[] = [];
  const r = ownerless({ party: leader("cy"), answers: { ben: "mine" }, leaderPick: async (l) => (picks.push(l), "live") });
  try {
    const out = (await r.ben()) as Lost;
    assert.equal(out.status, "conflict-lost", "Ben's \"mine\" did not win alone");
    assert.deepEqual(r.asked, ["ben"], "only the side with an owner is asked");
    assert.deepEqual(picks, ["cy"], "the leader was asked");
    const d = r.director.decisions.at(-1)!;
    assert.equal(d.by, "leader");
    assert.match(d.why, /no owner to agree/);
    assert.equal(r.cards.at(-1)!.sides[1]!.name, "the Director");
  } finally {
    r.done();
  }
});

test("An ownerless side in everyone mode goes to a vote; the vote's winner stands", async () => {
  let voted = 0;
  const r = ownerless({ party: everyone(), answers: { ben: "mine" }, vote: async () => (voted++, { ana: "change", cy: "change" }) });
  try {
    const out = await r.ben();
    assert.equal(out.status, "merged");
    assert.equal(voted, 1);
    assert.equal(r.director.decisions.at(-1)!.by, "vote");
    assert.match(read(r.live, "scripts/player.gd"), /SPEED := 150/);
  } finally {
    r.done();
  }
});

test("An ownerless side with no leader or vote set up: the Director picks, undoable; an owner who gives way decides", async () => {
  const r = ownerless({ answers: { ben: "mine" } });
  try {
    await r.ben();
    const d = r.director.decisions.at(-1)!;
    assert.equal(d.by, "director");
    assert.equal(d.undoable, true);
    assert.equal(d.pick, "live");
  } finally {
    r.done();
  }
  // Ben says "theirs": nobody objects to the ownerless side's version.
  const g = ownerless({ party: leader("cy"), answers: { ben: "theirs" }, leaderPick: async () => assert.fail("the leader is not needed") });
  try {
    await g.ben();
    const d = g.director.decisions.at(-1)!;
    assert.equal(d.by, "owners");
    assert.equal(d.pick, "live");
  } finally {
    g.done();
  }
  // Ben doesn't mind either: nobody with a say minded, the Director's pick (undoable).
  const n = ownerless({ party: leader("cy"), answers: { ben: "either" }, leaderPick: async () => assert.fail("the leader is not needed") });
  try {
    await n.ben();
    const d = n.director.decisions.at(-1)!;
    assert.equal(d.by, "director");
    assert.equal(d.undoable, true);
    assert.match(d.why, /nobody with a say minded/);
  } finally {
    n.done();
  }
});

// ---------------------------------------------------------------- one rework offer per decision

for (const untilLive of [true, false]) {
  test(`T-51b follow-up 6 (untilLive ${untilLive}): a "keep live" decision after the queue gave up sends no second rework offer`, async () => {
    let release!: () => void;
    const hold = new Promise<void>((res) => (release = res));
    const r = rig({
      untilLive,
      shortQueue: true,
      directorTimeoutMs: 80,
      timeoutMs: 5000,
      ask: async () => {
        await hold;
        return "mine";
      },
      vote: async () => ({}),
      party: everyone(["ana", "ben"], 5000),
    });
    try {
      assert.equal((await r.first()).status, "merged");
      // The queue gives up first: Ben's change goes back to his worker (that is the one offer).
      assert.equal((await r.ben()).status, "rework");
      // The case closes as soon as the queue stops waiting (nobody keeps being asked).
      await until(() => r.director.decisions.length === 1, "the case closed when the queue gave up", 1000);
      release();
      await sleep(50);
      const d = r.director.decisions[0]!;
      assert.equal(d.pick, "live");
      assert.ok(d.failed, "withdrawn");
      assert.match(d.why, /set aside before going live/);
      assert.equal(d.undoable, false);
      assert.deepEqual(r.offers, [], "no buddy offer on top of the queue's rework");
      assert.ok(!r.notices.some((n) => /kept/.test(n)), "nothing announced as kept");
      assert.equal(r.history.length, 1);
      assert.match(read(r.live, "scripts/player.gd"), /260/);
    } finally {
      r.done();
    }
  });
}

test("Exactly one rework offer per decision: a decision that is settled again offers nothing more", async () => {
  const r = rig({ party: leader("ana"), answers: { ana: "mine", ben: "mine" } });
  try {
    await r.first();
    const out = (await r.ben()) as Lost;
    assert.equal(r.offers.length, 1);
    // A late or repeated queue word on the same decision changes nothing.
    r.director.settled(out.decisionId, "failed", "late");
    r.director.settled(out.decisionId, "live", "late");
    assert.equal(r.offers.length, 1);
    assert.deepEqual(r.offers.map((x) => x.decision), [out.decisionId]);
  } finally {
    r.done();
  }
});

// ---------------------------------------------------------------- restart (P4)

const kase = (id = "t1"): ConflictCase => {
  const b = (x: string) => Buffer.from(PLAYER.replace("200", x));
  return {
    change: { id, laneId: "feel", ownerId: "ben", title: "Slower hero" },
    live: { id: `${id}-live`, laneId: "hero", ownerId: "ana", title: "Faster hero" },
    files: [{ path: "scripts/player.gd", base: b("200"), live: b("260"), change: b("150") }],
    changeFiles: new Map([["scripts/player.gd", b("150")], ["scripts/coin.gd", Buffer.from("extends Node\nconst VALUE := 9\n")]]),
    changeBase: new Map([["scripts/player.gd", b("200")], ["scripts/coin.gd", Buffer.from("extends Node\nconst VALUE := 1\n")]]),
  };
};

test("P4: a restart mid-case reopens it with only the time that was left; a case already over times out at once", async () => {
  const root = tmp("bp-t51c-p4-");
  try {
    const journal: CaseEvent[] = [];
    const never = () => new Promise<never>(() => {});
    const one = new DirectorResolver({ ask: never, party: everyone(["ana", "ben"], 600), vote: never, parking: new ParkingLot(join(root, "parked")), journal: (e) => journal.push(structuredClone(e)) });
    const t0 = Date.now();
    const open = one.resolve(kase());
    await until(() => journal.some((e) => e.event === "case-open"), "the case is journaled when it opens");
    const opened = journal.find((e) => e.event === "case-open")! as Extract<CaseEvent, { event: "case-open" }>;
    assert.ok(existsSync(join(root, "parked", "cases", `${opened.cardId}.json`)), "its files are saved");
    // The "restart": a copy of the folder as it was 200 ms into the case.
    await sleep(200);
    cpSync(join(root, "parked"), join(root, "after"), { recursive: true });
    const asked: string[] = [];
    const lot = new ParkingLot(join(root, "after"));
    const two = new DirectorResolver({ ask: async (o) => (asked.push(o), never()), party: everyone(["ana", "ben"], 600), vote: never, parking: lot });
    const saved = lot.loadCase(opened.cardId)!;
    assert.equal(saved.case.changeFiles!.get("scripts/coin.gd")!.toString(), "extends Node\nconst VALUE := 9\n");
    const t1 = Date.now();
    const res = await two.resume(saved, opened.card);
    const took = Date.now() - t1;
    assert.equal(res.decision!.by, "timeout");
    assert.equal(res.decision!.cardId, opened.cardId, "same card");
    assert.ok(took < 550, `only the time left (${took} ms of 600)`);
    assert.ok(Date.now() - t0 >= 590, "the case still got its whole timeout overall");
    assert.deepEqual(asked.sort(), ["ana", "ben"], "the owners are asked again");
    assert.ok(took >= 300, `it did wait for the time left (${took} ms)`);
    await open;
    // A case whose deadline passed while the party was down: the Director's pick at once, nobody asked.
    const late: string[] = [];
    const three = new DirectorResolver({ ask: async (o) => (late.push(o), never()), party: everyone(["ana", "ben"], 600), parking: new ParkingLot(join(root, "after")) });
    const t2 = Date.now();
    const gone = await three.resume(saved, { ...opened.card, deadlineAt: Date.now() - 1 });
    assert.ok(Date.now() - t2 < 200);
    assert.equal(gone.decision!.by, "timeout");
    assert.equal(gone.decision!.undoable, true);
    assert.deepEqual(late, []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("P4: after a restart, a Director's pick made before it still undoes with one tap (and parks what it replaces)", async () => {
  const r = rig({ party: everyone(["ana", "ben", "cy"], 120), parking: new ParkingLot(join(tmp("bp-t51c-lot-"), "parked")), ask: () => new Promise<never>(() => {}), vote: () => new Promise<never>(() => {}) });
  try {
    await r.first();
    const out = (await r.ben()) as Lost;
    assert.equal(out.status, "conflict-lost");
    const record = r.history.at(-1)!;
    assert.equal(record.by, "timeout");
    const card = (r.journal.find((e) => e.event === "case-open") as Extract<CaseEvent, { event: "case-open" }>).card;
    // Before T-51c a new resolver had no record of it: "no decision".
    const dir = (r.director.parking as unknown as { dir: string }).dir;
    const lot = new ParkingLot(dir);
    const shown: ConflictCardView[] = [];
    const fresh = new DirectorResolver({ ask: async () => "either", parking: lot, card: (c) => shown.push(c) });
    await assert.rejects(fresh.undo(record.id, (p) => r.q.restore(p)), /no decision/);
    const { resolution: _x, ...stored } = record;
    assert.ok(fresh.adopt(JSON.parse(JSON.stringify(stored)), lot.loadCase(record.cardId!), card));
    assert.equal(shown.at(-1)!.decided!.undoable, true, "its card is back with Undo");
    assert.equal(shown.at(-1)!.stage, "timed-out");
    const back = await fresh.undo(record.id, (p) => r.q.restore(p));
    assert.equal(back.status, "merged");
    assert.match(read(r.live, "scripts/player.gd"), /SPEED := 150/);
    assert.match(read(r.live, "scripts/coin.gd"), /VALUE := 9/);
    assert.ok(lot.list().some((p) => p.taskId === "ana-faster" && p.reason.startsWith("undone")), "the undo parked Ana's version");
    // Not adopted twice, and nothing that can't be undone is adopted.
    assert.equal(fresh.adopt(stored, undefined, card), false);
    assert.equal(fresh.adopt({ ...stored, id: "x", undoable: false }), false);
    assert.equal(fresh.adopt({ ...stored, id: "y", undo: "park-999" }), false);
  } finally {
    r.done();
  }
});

test("A decision made before the restart whose kept change was not live yet is finished without asking again", async () => {
  const asked: string[] = [];
  const history: DecisionRecord[] = [];
  const offers: string[] = [];
  const lot = new ParkingLot();
  const r = new DirectorResolver({ ask: async (o) => (asked.push(o), "either"), untilLive: true, parking: lot, history: (x) => history.push(x), offerRework: (o) => offers.push(o) });
  const c = kase("t9");
  lot.saveCase("conflict-t9", { case: c });
  const card: ConflictCardView = {
    id: "conflict-t9", text: "t", files: ["scripts/player.gd"],
    sides: [{ pick: "change", ownerId: "ben", name: "Ben", title: "Slower hero", taskId: "t9" }, { pick: "live", ownerId: "ana", name: "Ana", title: "Faster hero", taskId: "t9-live" }],
    options: [{ pick: "change", label: "a" }, { pick: "live", label: "b" }], recommended: "live", recommendedWhy: "w", stage: "asking-owners", deadlineAt: Date.now() + 60_000,
  };
  const res = await r.resume(lot.loadCase("conflict-t9")!, card, { pick: "change", by: "owners", why: "both owners picked it" });
  assert.deepEqual(asked, []);
  assert.equal(res.decision!.by, "owners");
  assert.ok(r.isPending(res.decision!.id), "still waits for the kept change to go live");
  r.settled(res.decision!.id, "live", "after the restart");
  assert.equal(history.length, 1);
  assert.deepEqual(offers, ["ana"]);
});

// ---------------------------------------------------------------- corrupt parking files

test("A corrupt file in the parking folder is moved aside and logged; the resolver keeps working", async () => {
  const root = tmp("bp-t51c-corrupt-");
  try {
    const dir = join(root, "parked");
    const good = new ParkingLot(dir);
    const kept = good.park({ taskId: "t", laneId: "l", title: "T", files: new Map([["a.gd", Buffer.from("x")]]), decisionId: "d", reason: "r" });
    writeFileSync(join(dir, "park-7.json"), '{"id":"park-7","files":[["a.gd"');
    writeFileSync(join(dir, "park-8.json"), "null");
    mkdirSync(join(dir, "cases"), { recursive: true });
    writeFileSync(join(dir, "cases", "conflict-bad.json"), "{nope");
    const logs: string[] = [];
    const lot = new ParkingLot(dir, Date.now, (l) => logs.push(l));
    assert.equal(lot.list().length, 1);
    assert.equal(lot.get(kept.id)!.files.get("a.gd")!.toString(), "x");
    assert.equal(lot.corrupt.length, 2);
    assert.equal(logs.length, 2);
    assert.match(logs[0]!, /moved aside/);
    assert.ok(readdirSync(dir).filter((f) => f.includes(".corrupt-")).length === 2, "kept for a look, not deleted");
    assert.equal(lot.loadCase("conflict-bad"), undefined);
    assert.equal(lot.corrupt.length, 3);
    // A new park does not reuse a corrupt file's number, and the resolver decides as usual.
    const r = new DirectorResolver({ ask: async (o) => (o === "ana" ? "mine" : "theirs"), parking: lot });
    const res = await r.resolve(kase());
    assert.equal(res.decision!.by, "owners");
    assert.ok(lot.list().length >= 2);
    assert.throws(() => lot.saveCase("../x", { case: kase() }), /bad case key/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("Two lots on the same folder (a party recreated in the same process) never reuse a parked id, and see each other's new entries", () => {
  const root = tmp("bp-t51c-two-lots-");
  try {
    const dir = join(root, "parked");
    const one = new ParkingLot(dir);
    const two = new ParkingLot(dir);
    const a = one.park({ taskId: "a", laneId: "l", title: "A", files: new Map([["a.gd", Buffer.from("1")]]), decisionId: "d1", reason: "r" });
    const b = two.park({ taskId: "b", laneId: "l", title: "B", files: new Map([["b.gd", Buffer.from("2")]]), decisionId: "d2", reason: "r" });
    assert.notEqual(a.id, b.id);
    assert.equal(two.get(a.id)!.taskId, "a", "parked by the other lot after this one loaded");
    assert.equal(new ParkingLot(dir).list().length, 2);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
