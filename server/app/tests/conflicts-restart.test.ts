/**
 * T-51c: a party's lane disagreements survive a restart (spot-check probe
 * P4). decisions.jsonl holds the decision records and the case journal; the
 * parking lot holds each case's files. A restarted party (a new
 * PartyConflicts on a copy of the folder, as it was when the old process
 * stopped) shows the decided card again with one-tap Undo, reopens an open
 * case with only the time it had left, and sends a kept change that was not
 * live yet through the game's queue. Also: closing the party leaves no
 * timer behind once its cases end. Fake queue, no model: $0.
 */
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { conflictRegistrySize, partyConflicts, PartyConflicts } from "../src/conflicts.ts";
import type { Outcome, Parked } from "../../mergequeue/src/types.ts";
import { sleep, until } from "./helpers.ts";

const b = (x: string) => Buffer.from(`extends Node\nconst S := ${x}\n`);
const kase = (i: number) => ({
  change: { id: `c${i}`, laneId: "x", ownerId: "b", title: `Slower ${i}` },
  live: { id: `l${i}`, laneId: "y", ownerId: "a", title: `Faster ${i}` },
  files: [{ path: "p.gd", base: b("1"), live: b("2"), change: b(String(i + 3)) }],
  changeFiles: new Map([["p.gd", b(String(i + 3))], ["q.gd", b("9")]]),
  changeBase: new Map([["p.gd", b("1")], ["q.gd", b("0")]]),
});
const board = () => ({
  party: { id: "p", mode: "everyone", hostId: "a" },
  members: [{ id: "a", name: "Ana" }, { id: "b", name: "Ben" }],
  lanes: [], tasks: [], cards: [], claims: [], status: [],
});
const merged: Outcome = { status: "merged", version: "m9", batch: [], ms: 1, cached: [] };

function fakeQueue() {
  const restored: Parked[] = [];
  return { restored, restore: async (p: Parked) => (restored.push(p), merged) };
}

test("P4: restart after a decision and mid-case: Undo still works, the card is back, the open case ends with the time it had left", async () => {
  const dir = mkdtempSync(join(tmpdir(), "bp-t51c-restart-"));
  const before = new PartyConflicts({ board: () => board() as never, say: () => undefined, changed: () => undefined, queue: () => undefined, dir, timeoutMs: 800 });
  // A decision on the timeout (nobody answers): the Director's pick, undoable.
  const first = before.director.resolve(kase(1));
  await until(() => before.session().some((c) => c.stage === "asking-owners"), "case 1 open");
  const d1 = (await first).decision!;
  assert.equal(d1.by, "timeout");
  // A second case is open when the server stops, about 300 ms in.
  const t0 = Date.now();
  const open = before.director.resolve(kase(2));
  await until(() => before.session().filter((c) => c.stage === "asking-owners").length === 1, "case 2 open");
  const openCard = before.session().find((c) => c.stage === "asking-owners")!;
  await sleep(300);
  const copy = mkdtempSync(join(tmpdir(), "bp-t51c-restart-copy-"));
  cpSync(dir, copy, { recursive: true });
  before.close();

  // The restarted party (the old one's case finishes in its own folder, not this copy).
  const q = fakeQueue();
  const said: string[] = [];
  const after = new PartyConflicts({ board: () => board() as never, say: (m) => void said.push(m), changed: () => undefined, queue: () => q as never, dir: copy, timeoutMs: 800 });
  assert.deepEqual(after.reloaded, { decisions: 1, open: 1, skipped: 0 });
  const shown = after.session().find((c) => c.decided?.decisionId === d1.id);
  assert.ok(shown, "the decided card is shown again");
  assert.equal(shown.decided!.undoable, true);
  assert.equal(after.decisions().length, 1, "the journal lines are not decisions");
  // One tap still undoes it, through the game's queue; the undo parks the version it replaced (with all its files).
  assert.deepEqual(await after.undo("b", d1.id), { ok: true });
  assert.equal(q.restored.length, 1);
  assert.equal(q.restored[0]!.files.get("p.gd")!.toString(), b("4").toString());
  assert.equal(q.restored[0]!.files.get("q.gd")!.toString(), b("9").toString(), "the whole parked change comes back");
  assert.ok(after.parking.list().some((p) => p.taskId === "l1" && p.reason.startsWith("undone")));
  assert.ok(after.decisions().find((d) => d.id === d1.id)!.undoneAt);

  // Nothing is asked before the Board is attached; then the open case reopens with the same card and deadline.
  assert.equal(after.waitingToResume(), 1);
  assert.deepEqual(said, []);
  const t1 = Date.now();
  after.resume();
  after.resume();
  await until(() => after.session().some((c) => c.id === openCard.id && c.stage === "asking-owners"), "case 2 is open again");
  assert.equal(after.session().find((c) => c.id === openCard.id)!.deadlineAt, openCard.deadlineAt);
  assert.deepEqual(said.sort(), ["a", "b"], "both owners are asked again, once");
  await until(() => after.decisions().some((d) => d.cardId === openCard.id), "case 2 decided", 3000);
  const took = Date.now() - t1;
  const d2 = after.decisions().find((d) => d.cardId === openCard.id)!;
  assert.equal(d2.by, "timeout");
  assert.equal(d2.undoable, true);
  assert.ok(took < 700, `only the time that was left (${took} ms of 800)`);
  assert.ok(Date.now() - t0 >= 780, "the friends still got the whole timeout overall");
  after.close();
  // The old party's case was detached by close (it would end on its own timeout if the process lived on).
  void open;
});

test("restart with a decision whose kept change was not live yet: it goes through the game's queue, then it is final", async () => {
  const dir = mkdtempSync(join(tmpdir(), "bp-t51c-pending-"));
  const recommender = { recommend: async () => ({ pick: "change" as const, why: "it fixes a report" }) };
  // Owners who are not in the party don't mind: the Director's pick (Ben's change) is kept, waiting to go live.
  const gone = () => ({ ...board(), members: [{ id: "h", name: "Hal" }] });
  const before = new PartyConflicts({ board: () => gone() as never, say: () => undefined, changed: () => undefined, queue: () => undefined, dir, timeoutMs: 5000, recommender });
  const kept = (await before.director.resolve(kase(3))).decision!;
  assert.equal(kept.pick, "change");
  assert.ok(before.resolver.isPending(kept.id));
  assert.equal(before.decisions().length, 0, "not final before it is live");
  // The server stops before the queue says it went live (a new process: a copy of the folder).
  const q = fakeQueue();
  const copy = mkdtempSync(join(tmpdir(), "bp-t51c-pending-copy-"));
  cpSync(dir, copy, { recursive: true });
  const after = new PartyConflicts({ board: () => gone() as never, say: () => undefined, changed: () => undefined, queue: () => q as never, dir: copy, timeoutMs: 5000, recommender });
  assert.equal(after.reloaded.open, 1);
  after.resume();
  await until(() => after.decisions().length === 1, "final once the queue put it live");
  assert.equal(q.restored.length, 1);
  const p = q.restored[0]!;
  assert.equal(p.files.get("p.gd")!.toString(), b("6").toString(), "Ben's kept version");
  assert.equal(p.files.get("q.gd")!.toString(), b("9").toString());
  assert.equal(p.base!.get("p.gd")!.toString(), b("2").toString(), "it expects what was live when the case opened");
  assert.equal(p.base!.get("q.gd")!.toString(), b("0").toString());
  const d = after.decisions()[0]!;
  assert.equal(d.by, "director");
  assert.equal(d.pick, "change");
  assert.equal(d.undoable, true);
  assert.ok(!d.failed);
  // Without a queue after the restart the decision is recorded as failed, and nothing is lost (parked for its owner).
  const dir2 = mkdtempSync(join(tmpdir(), "bp-t51c-pending2-"));
  const b2 = new PartyConflicts({ board: () => gone() as never, say: () => undefined, changed: () => undefined, queue: () => undefined, dir: dir2, timeoutMs: 5000, recommender });
  await b2.director.resolve(kase(4));
  const copy2 = mkdtempSync(join(tmpdir(), "bp-t51c-pending2-copy-"));
  cpSync(dir2, copy2, { recursive: true });
  const a2 = new PartyConflicts({ board: () => gone() as never, say: () => undefined, changed: () => undefined, queue: () => undefined, dir: copy2, timeoutMs: 5000, recommender, queueWaitMs: 0 });
  a2.resume();
  await until(() => a2.decisions().length === 1, "recorded");
  assert.match(a2.decisions()[0]!.why, /did not go live/);
  assert.ok(a2.parking.list().some((x) => x.taskId === "c4" && x.reason.startsWith("kept but failed")));
});

test("restart: a case whose files were lost is closed in the journal, and a torn or corrupt line is skipped", async () => {
  const dir = mkdtempSync(join(tmpdir(), "bp-t51c-lost-"));
  const before = new PartyConflicts({ board: () => board() as never, say: () => undefined, changed: () => undefined, queue: () => undefined, dir, timeoutMs: 300 });
  const open = before.director.resolve(kase(5));
  await until(() => before.session().some((c) => c.stage === "asking-owners"), "open");
  const copy = mkdtempSync(join(tmpdir(), "bp-t51c-lost-copy-"));
  cpSync(dir, copy, { recursive: true });
  before.close();
  void open;
  // Its saved files are gone and the journal ends in a torn line.
  const { rmSync, appendFileSync } = await import("node:fs");
  rmSync(join(copy, "parked", "cases"), { recursive: true, force: true });
  appendFileSync(join(copy, "decisions.jsonl"), '{"event":"case-open","card');
  const logs: string[] = [];
  const after = new PartyConflicts({ board: () => board() as never, say: () => undefined, changed: () => undefined, queue: () => undefined, dir: copy, timeoutMs: 300, log: (l) => logs.push(l) });
  assert.deepEqual(after.reloaded, { decisions: 0, open: 0, skipped: 1 });
  assert.ok(logs.some((l) => /no saved files/.test(l)));
  assert.match(readFileSync(join(copy, "decisions.jsonl"), "utf8"), /"case-closed"/);
});

test("closing the party mid-vote: the case, prep and vote timers stop holding the process at once", async () => {
  const dir = mkdtempSync(join(tmpdir(), "bp-t51c-timers-"));
  const three = () => ({ ...board(), members: [...board().members, { id: "c", name: "Cy" }] });
  const pc = new PartyConflicts({ board: () => three() as never, say: () => undefined, changed: () => undefined, queue: () => undefined, dir, timeoutMs: 60_000, voteMs: 60_000 });
  void pc.director.resolve(kase(6));
  await until(() => pc.session().some((c) => c.stage === "asking-owners" && c.waitingFor.length === 2), "owners asked");
  const id = pc.session()[0]!.id;
  assert.ok(pc.pick("a", id, "live").ok);
  assert.ok(pc.pick("b", id, "change").ok);
  await until(() => pc.session().some((c) => c.stage === "vote"), "vote open");
  assert.equal(pc.refTimers(), 2, "the case's deadline and the vote");
  pc.close();
  assert.equal(pc.refTimers(), 0);
  assert.equal(pc.decisions().length, 0, "nothing decided by closing");
});

test("restart before the game's queue exists (it is made on the party's first build): the kept change waits for it, then goes live", async () => {
  const dir = mkdtempSync(join(tmpdir(), "bp-t51c-lazy-"));
  const recommender = { recommend: async () => ({ pick: "change" as const, why: "it fixes a report" }) };
  const gone = () => ({ ...board(), party: { ...board().party, gameSlug: "g1" }, members: [{ id: "h", name: "Hal" }] });
  const before = new PartyConflicts({ board: () => gone() as never, say: () => undefined, changed: () => undefined, queue: () => undefined, dir, timeoutMs: 5000, recommender });
  await before.director.resolve(kase(7));
  const copy = mkdtempSync(join(tmpdir(), "bp-t51c-lazy-copy-"));
  cpSync(dir, copy, { recursive: true });
  // The real wiring: the party reads the game's queue from the registry, which has none yet.
  const q = fakeQueue();
  const made = new Map<string, unknown>();
  const queues = { has: (g: string) => made.has(g), get: (g: string) => made.get(g) as never };
  const after = partyConflicts({ partyId: "p", models: "none", board: () => gone() as never, say: () => undefined, changed: () => undefined, queues, dir: copy, timeoutMs: 5000 });
  after.resume();
  await sleep(150);
  assert.equal(after.decisions().length, 0, "still waiting for the queue, not failed");
  made.set("g1", q);
  await until(() => after.decisions().length === 1, "final once the queue exists", 5000);
  assert.equal(q.restored.length, 1);
  assert.ok(!after.decisions()[0]!.failed);
  after.close();
});

test("restart: a kept change the queue sends back to a worker (gone after the restart) is parked for its owner, not lost", async () => {
  const dir = mkdtempSync(join(tmpdir(), "bp-t51c-rework-"));
  const recommender = { recommend: async () => ({ pick: "change" as const, why: "it fixes a report" }) };
  const gone = () => ({ ...board(), members: [{ id: "h", name: "Hal" }, { id: "b", name: "Ben" }] });
  const before = new PartyConflicts({ board: () => gone() as never, say: () => undefined, changed: () => undefined, queue: () => undefined, dir, timeoutMs: 40, recommender });
  await before.director.resolve(kase(8));
  const copy = mkdtempSync(join(tmpdir(), "bp-t51c-rework-copy-"));
  cpSync(dir, copy, { recursive: true });
  const rework: Outcome = { status: "rework", reason: "p.gd changed since", newBase: "m3", files: ["p.gd"] };
  const offers: string[] = [];
  const after = new PartyConflicts({ board: () => gone() as never, say: () => undefined, changed: () => undefined, queue: () => ({ restore: async () => rework }) as never, dir: copy, timeoutMs: 40, recommender, rework: (o, p) => void offers.push(`${o}:${p.taskId}`) });
  after.resume();
  await until(() => after.decisions().length === 1, "recorded");
  const d = after.decisions()[0]!;
  assert.ok(d.failed);
  assert.match(d.why, /did not go live/);
  assert.ok(after.parking.list().some((p) => p.taskId === "c8" && p.reason.startsWith("kept but failed")), "Ben's change is parked");
  assert.deepEqual(offers, ["b:c8"], "one rework offer, to its owner");
});

test("restart keeps the in-memory window: a decision whose Undo was dropped (older than the last 20) does not get it back", async () => {
  const dir = mkdtempSync(join(tmpdir(), "bp-t51c-window-"));
  const before = new PartyConflicts({ board: () => board() as never, say: () => undefined, changed: () => undefined, queue: () => undefined, dir, timeoutMs: 30 });
  const ids: string[] = [];
  for (let i = 0; i < 23; i++) ids.push((await before.director.resolve(kase(20 + i))).decision!.id);
  const firstCard = before.decisions().find((d) => d.id === ids[0])!.cardId!;
  before.close();
  const after = new PartyConflicts({ board: () => board() as never, say: () => undefined, changed: () => undefined, queue: () => fakeQueue() as never, dir, timeoutMs: 30 });
  assert.equal(after.reloaded.decisions, 20);
  assert.match((await after.undo("a", ids[0]!)).note ?? "", /too old/);
  assert.deepEqual(await after.undo("a", ids[22]!), { ok: true });
  assert.equal(after.parking.loadCase(firstCard), undefined, "its saved case was dropped");
});

test("closing the party: open cases no longer keep the process alive (a stopping server exits at once)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "bp-t51c-exit-"));
  const pc = new PartyConflicts({ board: () => board() as never, say: () => undefined, changed: () => undefined, queue: () => undefined, dir, timeoutMs: 60_000 });
  void pc.director.resolve(kase(40));
  await until(() => pc.session().some((c) => c.stage === "asking-owners"), "open");
  assert.ok(pc.refTimers() > 0);
  pc.close();
  assert.equal(pc.refTimers(), 0, "right after close, no timer holds the process");
  // The real check: a process with an open 60 s case exits as soon as the party closes.
  const script = join(dir, "exit.ts");
  writeFileSync(script, `
import { PartyConflicts } from ${JSON.stringify(join(import.meta.dirname, "../src/conflicts.ts"))};
const b = (x: string) => Buffer.from("extends Node\\nconst S := " + x + "\\n");
const board = { party: { id: "p", mode: "everyone", hostId: "a" }, members: [{ id: "a", name: "Ana" }, { id: "b", name: "Ben" }], lanes: [], tasks: [], cards: [], claims: [], status: [] };
const pc = new PartyConflicts({ board: () => board as never, say: () => undefined, changed: () => undefined, queue: () => undefined, dir: ${JSON.stringify(join(dir, "child"))}, timeoutMs: 60000, voteMs: 60000 });
void pc.director.resolve({ change: { id: "c", laneId: "x", ownerId: "b", title: "S" }, live: { id: "l", laneId: "y", ownerId: "a", title: "F" }, files: [{ path: "p.gd", base: b("1"), live: b("2"), change: b("3") }] });
setTimeout(() => {
  const id = pc.session()[0]!.id;
  pc.pick("a", id, "live");
  pc.pick("b", id, "change");
  setTimeout(() => pc.close(), 100);
}, 200);
`);
  const t0 = Date.now();
  const r = spawnSync(process.execPath, ["--import", "tsx", script], { cwd: join(import.meta.dirname, ".."), encoding: "utf8", timeout: 30_000 });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(Date.now() - t0 < 15_000, `exited in ${Date.now() - t0} ms, not after the 60 s case`);
  // The journal still has the open case, so a restart reopens it.
  assert.match(readFileSync(join(dir, "child", "decisions.jsonl"), "utf8"), /"case-open"/);
  assert.doesNotMatch(readFileSync(join(dir, "child", "decisions.jsonl"), "utf8"), /"case-decided"/);
});

test("a party recreated in the same process (same folder) does not reopen a case the closed one still runs: one decision, Undo handed over", async () => {
  const dir = mkdtempSync(join(tmpdir(), "bp-t51c-same-"));
  // The closed party's case ends on its own timeout (the game's queue still waits for it); keep this test's loop alive.
  const hold = setInterval(() => undefined, 1000);
  try {
    const before = new PartyConflicts({ board: () => board() as never, say: () => undefined, changed: () => undefined, queue: () => undefined, dir, timeoutMs: 500 });
    const open = before.director.resolve(kase(50));
    await until(() => before.session().some((c) => c.stage === "asking-owners"), "open");
    const cardId = before.session()[0]!.id;
    before.close();
    const said: string[] = [];
    const after = new PartyConflicts({ board: () => board() as never, say: (m) => void said.push(m), changed: () => undefined, queue: () => fakeQueue() as never, dir, timeoutMs: 500 });
    assert.equal(after.reloaded.open, 0, "not reopened");
    after.resume();
    const d = (await open).decision!;
    await sleep(20);
    assert.deepEqual(said, [], "nobody asked twice");
    assert.equal(after.decisions().filter((x) => x.cardId === cardId).length, 1, "exactly one decision for the card");
    assert.ok(after.resolver.decisions.some((x) => x.id === d.id), "its Undo was handed to the new party");
    assert.deepEqual(await after.undo("a", d.id), { ok: true });
    after.close();
  } finally {
    clearInterval(hold);
  }
});

test("closed parties leave the in-process registry (no party is kept in memory after it closes and its cases end)", async () => {
  const hold = setInterval(() => undefined, 1000);
  try {
    const start = conflictRegistrySize();
    const dir = mkdtempSync(join(tmpdir(), "bp-t51c-leak-"));
    const pc = new PartyConflicts({ board: () => board() as never, say: () => undefined, changed: () => undefined, queue: () => undefined, dir, timeoutMs: 200 });
    const open = pc.director.resolve(kase(60));
    await until(() => pc.session().some((c) => c.stage === "asking-owners"), "open");
    assert.equal(conflictRegistrySize().owned, start.owned + 1);
    assert.equal(conflictRegistrySize().newest, start.newest + 1);
    pc.close();
    assert.equal(conflictRegistrySize().newest, start.newest, "closed: no longer the folder's party");
    await open;
    await sleep(20);
    assert.deepEqual(conflictRegistrySize(), start, "its case ended: nothing of it is left");
  } finally {
    clearInterval(hold);
  }
});

// ---------------------------------------------------------------- spot-check of PR 89 (gaps A, B, C and the doubled notice)

function room(dir: string, timeoutMs: number, members = board().members) {
  const said: string[] = [];
  const notices: string[] = [];
  const offers: string[] = [];
  let changed = 0;
  const st = { ...board(), members };
  const q = fakeQueue();
  const pc = new PartyConflicts({
    board: () => st as never, say: (m) => void said.push(m), changed: () => void changed++, queue: () => q as never, dir, timeoutMs,
    notice: (_m, _l, t) => void notices.push(t), rework: (o, p) => void offers.push(`${o}:${p.taskId}`),
  });
  return { pc, said, notices, offers, st, q, changes: () => changed };
}

test("gap C: a room closed and recreated mid-clash keeps the clash: the new room shows the card, gets the notice, the rework offer and Undo", async () => {
  const dir = mkdtempSync(join(tmpdir(), "bp-t51c-recreate-"));
  const hold = setInterval(() => undefined, 1000);
  try {
    const old = room(dir, 600);
    const open = old.pc.director.resolve(kase(70));
    await until(() => old.pc.session().some((c) => c.stage === "asking-owners" && c.waitingFor.length === 2), "open in the old room");
    const cardId = old.pc.session()[0]!.id;
    old.pc.close();
    const fresh = room(dir, 600);
    fresh.pc.resume();
    const shown = fresh.pc.session().find((c) => c.id === cardId);
    assert.ok(shown, "the new room shows the open card");
    assert.deepEqual([...shown.waitingFor].sort(), ["a", "b"]);
    assert.ok(fresh.pc.wants("a"));
    const d = (await open).decision!;
    await sleep(20);
    assert.equal(d.by, "timeout");
    assert.equal(fresh.notices.length, 1, "the notice reached the new room");
    assert.equal(old.notices.length, 0);
    assert.equal((fresh.notices[0]!.match(/one tap undoes it/gi) ?? []).length, 1, "said once");
    assert.deepEqual(fresh.offers, ["b:c70"], "the rework offer goes to the new room");
    assert.deepEqual(old.offers, []);
    const card = fresh.pc.session().find((c) => c.id === cardId)!;
    assert.equal(card.decided?.undoable, true);
    assert.deepEqual(await fresh.pc.undo("b", d.id), { ok: true });
    assert.equal(fresh.q.restored.length, 1);
    assert.equal(fresh.pc.decisions().filter((x) => x.cardId === cardId).length, 1, "one decision");
    fresh.pc.close();
  } finally {
    clearInterval(hold);
  }
});

test("gap C: in a recreated room the friends answer the clash the closed room opened, on the card and in chat", async () => {
  const dir = mkdtempSync(join(tmpdir(), "bp-t51c-recreate-answer-"));
  const hold = setInterval(() => undefined, 1000);
  try {
    const old = room(dir, 5000);
    const open = old.pc.director.resolve(kase(71));
    await until(() => old.pc.session().some((c) => c.stage === "asking-owners" && c.waitingFor.length === 2), "open");
    const cardId = old.pc.session()[0]!.id;
    old.pc.close();
    assert.equal(old.pc.pick("a", cardId, "live").ok, false, "the closed room takes no picks");
    const fresh = room(dir, 5000);
    assert.deepEqual(fresh.pc.pick("a", cardId, "live"), { ok: true });
    assert.equal(fresh.pc.hear("b", "theirs"), true);
    const d = (await open).decision!;
    await sleep(20);
    assert.equal(d.by, "owners");
    assert.equal(d.pick, "live");
    const card = fresh.pc.session().find((c) => c.id === cardId);
    assert.equal(card?.decided?.decisionId, d.id, "the decided card shows in the new room");
    assert.deepEqual(fresh.offers, ["b:c71"]);
    fresh.pc.close();
  } finally {
    clearInterval(hold);
  }
});

test("gap A: a member who leaves mid-vote takes their vote with them", async () => {
  const dir = mkdtempSync(join(tmpdir(), "bp-t51c-left-"));
  const r = room(dir, 5000, [...board().members, { id: "c", name: "Cy" }]);
  const open = r.pc.director.resolve(kase(72));
  await until(() => r.pc.session().some((c) => c.stage === "asking-owners" && c.waitingFor.length === 2), "open");
  const id = r.pc.session()[0]!.id;
  r.pc.pick("a", id, "live");
  r.pc.pick("b", id, "change");
  await until(() => r.pc.session().some((c) => c.stage === "vote"), "vote");
  assert.ok(r.pc.pick("c", id, "change").ok);
  r.st.members = r.st.members.filter((m) => m.id !== "c");
  r.pc.memberLeft("c");
  r.pc.pick("a", id, "live");
  r.pc.pick("b", id, "change");
  const d = (await open).decision!;
  assert.deepEqual(d.votes, { a: "live", b: "change" }, "Cy's vote left with Cy");
  assert.equal(d.by, "director", "a tie, not Cy's pick");
  r.pc.close();
});

test("gap B: with two open clashes, a chat answer goes to the newest question", async () => {
  const dir = mkdtempSync(join(tmpdir(), "bp-t51c-two-"));
  const r = room(dir, 3000);
  const first = r.pc.director.resolve(kase(73));
  await until(() => r.pc.session().filter((c) => c.stage === "asking-owners").length === 1, "first open");
  const second = r.pc.director.resolve({ ...kase(74), files: [{ path: "z.gd", base: b("1"), live: b("2"), change: b("5") }] });
  await until(() => r.pc.session().filter((c) => c.stage === "asking-owners").length === 2, "second open");
  const [older, newer] = r.pc.session();
  assert.equal(r.pc.hear("a", "mine"), true);
  const now = r.pc.session();
  assert.ok(now.find((c) => c.id === newer!.id)!.waitingFor.every((m) => m !== "a"), "the newest card got the answer");
  assert.ok(now.find((c) => c.id === older!.id)!.waitingFor.includes("a"), "the older one still waits for Ana");
  r.pc.pick("a", older!.id, "either");
  r.pc.pick("b", older!.id, "either");
  r.pc.pick("b", newer!.id, "either");
  await Promise.all([first, second]);
  r.pc.close();
});

test("gap C: a vote the closed room starts through the recreated room does not hold the process once both rooms close", async () => {
  const dir = mkdtempSync(join(tmpdir(), "bp-t51c-recreate-vote-"));
  const hold = setInterval(() => undefined, 1000);
  try {
    const old = room(dir, 5000, [...board().members, { id: "c", name: "Cy" }]);
    void old.pc.director.resolve(kase(75));
    await until(() => old.pc.session().some((c) => c.stage === "asking-owners" && c.waitingFor.length === 2), "open");
    const cardId = old.pc.session()[0]!.id;
    old.pc.close();
    const fresh = room(dir, 5000, [...board().members, { id: "c", name: "Cy" }]);
    fresh.pc.pick("a", cardId, "live");
    fresh.pc.pick("b", cardId, "change");
    await until(() => fresh.pc.session().some((c) => c.id === cardId && c.stage === "vote"), "the vote opens in the new room");
    fresh.pc.close();
    assert.equal(old.pc.refTimers(), 0);
    assert.equal(fresh.pc.refTimers(), 0);
  } finally {
    clearInterval(hold);
  }
});
