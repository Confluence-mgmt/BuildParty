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
import { PartyConflicts } from "../src/conflicts.ts";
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
  await open;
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
  // The server stops before the queue says it went live.
  const q = fakeQueue();
  const after = new PartyConflicts({ board: () => gone() as never, say: () => undefined, changed: () => undefined, queue: () => q as never, dir, timeoutMs: 5000, recommender });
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
  const a2 = new PartyConflicts({ board: () => gone() as never, say: () => undefined, changed: () => undefined, queue: () => undefined, dir: dir2, timeoutMs: 5000, recommender });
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
  await open;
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

test("closing the party leaves no timer behind once its open cases end (vote stage included)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "bp-t51c-timers-"));
  const timers = () => process.getActiveResourcesInfo().filter((x) => x === "Timeout").length;
  await sleep(20);
  const baseline = timers();
  const three = () => ({ ...board(), members: [...board().members, { id: "c", name: "Cy" }] });
  const pc = new PartyConflicts({ board: () => three() as never, say: () => undefined, changed: () => undefined, queue: () => undefined, dir, timeoutMs: 2500, voteMs: 60_000 });
  const open = pc.director.resolve(kase(6));
  await until(() => pc.session().some((c) => c.stage === "asking-owners" && c.waitingFor.length === 2), "owners asked");
  const id = pc.session()[0]!.id;
  assert.ok(pc.pick("a", id, "live").ok);
  assert.ok(pc.pick("b", id, "change").ok);
  await until(() => pc.session().some((c) => c.stage === "vote"), "vote open");
  assert.ok(timers() > baseline, "the case and the vote hold timers");
  pc.close();
  const r = await open;
  // Nobody is asked any more: the Director's pick, undoable (the vote ran out empty, or the case timed out).
  assert.ok(["director", "timeout"].includes(r.decision!.by), r.decision!.by);
  assert.equal(r.decision!.undoable, true);
  await sleep(20);
  assert.equal(timers(), baseline, "every timer is cleared");
});
