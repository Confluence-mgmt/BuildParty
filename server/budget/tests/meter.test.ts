// Budget thresholds (T-32b): the 80% warning, the 100% queue, the host
// raising the budget, cost asks, per-task cost storage, and the cost scope
// that charges model calls to the right party, agent and lane.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { admitted, budgets, GLOBAL_PARTY, setUnscopedWarning, meteredRunner, MemoryCostStore, PartyBudget, recordSpend, SqliteCostStore, withCost, type BoardLike, type SqliteLike } from "../src/index.ts";
import { buildMinutes, aboutTime, resetDate } from "../src/words.ts";

// T-48: what players and hosts read never talks money.
const MONEY = /\bbudget|\bcosts?\b|\bspen[dt]|\bdollar|\$\s?\d/i;

function board(budgetUsd = 10): BoardLike {
  return {
    party: { hostId: "m-host", budgetUsd },
    members: [
      { id: "m-host", name: "Ana" },
      { id: "m-ben", name: "Ben" },
    ],
    lanes: [
      { id: "lane-combat", name: "Combat", ownerId: "m-ben" },
      { id: "lane-world", name: "World", ownerId: "m-host" },
    ],
  };
}

function meter(budgetUsd = 10) {
  const said: { to: string; text: string }[] = [];
  const status: { text: string; pct: number }[] = [];
  const b = new PartyBudget("p1", new MemoryCostStore());
  b.hooks = { board: () => board(budgetUsd), say: (to, text) => said.push({ to, text }), status: (text, pct) => status.push({ text, pct }) };
  return { b, said, status };
}

test("budget threshold: the host is warned once at 80%, others are not", () => {
  const { b, said } = meter(10);
  b.record({ usd: 5, agent: "studio", laneId: "lane-combat", taskId: "P-01" });
  assert.equal(b.level(), "ok");
  assert.equal(said.length, 0);
  b.record({ usd: 3.1, agent: "studio", laneId: "lane-world", taskId: "P-02" });
  assert.equal(b.level(), "warn");
  assert.equal(said.length, 1);
  assert.equal(said[0].to, "m-host");
  // T-48: a soft note in usage words, never money.
  assert.match(said[0].text, /close to this month's building allowance \(81% used\); your plan resets on [A-Z][a-z]+ 1\./);
  assert.doesNotMatch(said[0].text, MONEY);
  b.record({ usd: 0.5, agent: "buddy", memberId: "m-ben" });
  assert.equal(said.length, 1, "warned once per budget");
});

test("budget threshold: at 100% new jobs queue until the host raises the budget", async () => {
  const { b, said, status } = meter(2);
  b.record({ usd: 2.2, agent: "studio", laneId: "lane-combat", taskId: "P-01" });
  assert.equal(b.level(), "full");
  assert.ok(said.some((s) => s.to === "m-host" && /Building pauses until [A-Z][a-z]+ 1, or upgrade your plan\./.test(s.text)));
  let started = false;
  const job = b.admit({ what: "P-02: Add the dash", laneId: "lane-combat", taskId: "P-02" }).then(() => (started = true));
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(started, false, "the job waits");
  assert.equal(b.waiting, 1);
  assert.deepEqual(b.view().waiting.map((w) => w.taskId), ["P-02"]);
  assert.ok(said.some((s) => s.to === "m-ben" && /studio is paused until building resumes on [A-Z][a-z]+ 1/.test(s.text)), "friends hear why");
  assert.match(status.at(-1)!.text, /^Building this month: 100% used; 1 job paused until building resumes$/);
  // A raise that is still under what was spent keeps the job waiting.
  assert.equal(b.raise(2.1).ok, true);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(started, false);
  // A real raise starts it.
  const r = b.raise(5);
  assert.deepEqual(r, { ok: true, started: 1 });
  await job;
  assert.equal(started, true);
  assert.equal(b.level(), "ok");
  assert.ok(said.some((s) => s.to === "m-ben" && /^Building is back on\. 1 waiting job starts now\.$/.test(s.text)));
  assert.equal(b.raise(-1).ok, false);
  for (const s of said) assert.doesNotMatch(s.text, MONEY, `T-48: no money words: ${s.text}`);
  for (const s of status) assert.doesNotMatch(s.text, MONEY, `T-48: no money words: ${s.text}`);
});

test("budget threshold: under 100% a job starts at once; a raise re-arms the 80% warning", async () => {
  const { b, said } = meter(10);
  await b.admit({ what: "P-01" });
  b.record({ usd: 9, agent: "studio" });
  assert.equal(said.filter((s) => /Heads up/.test(s.text)).length, 1);
  b.raise(20);
  b.record({ usd: 7, agent: "studio" });
  assert.equal(said.filter((s) => /Heads up/.test(s.text)).length, 2, "a new budget warns again at its own 80%");
});

test("the meter shows spent, remaining, per lane and per agent", () => {
  const { b } = meter(10);
  b.record({ usd: 1.5, agent: "studio", laneId: "lane-combat", taskId: "P-01", what: "P-01: Add the dash" });
  b.record({ usd: 0.5, agent: "studio", laneId: "lane-combat", taskId: "P-03" });
  b.record({ usd: 1, agent: "studio", laneId: "lane-world", taskId: "P-02" });
  b.record({ usd: 0.02, agent: "buddy", memberId: "m-ben" });
  b.record({ usd: 0.3, agent: "director" });
  b.record({ usd: 0, agent: "director" });
  const v = b.view();
  assert.equal(v.budgetUsd, 10);
  assert.equal(v.spentUsd, 3.32);
  assert.equal(v.remainingUsd, 6.68);
  assert.equal(v.level, "ok");
  assert.deepEqual(v.perLane, [
    { laneId: "lane-combat", name: "Combat", usd: 2, tasks: 2 },
    { laneId: "lane-world", name: "World", usd: 1, tasks: 1 },
  ]);
  assert.deepEqual(v.perAgent.map((a) => [a.agent, a.usd]), [["studio", 3], ["director", 0.3], ["buddy", 0.02]]);
  assert.equal(v.recent.length, 5, "zero costs are not stored");
  assert.equal(v.taskUsd, 1, "estimates use the party's own average per task");
});

test("costs are stored per task in SQLite and survive a restart (no second warning)", () => {
  const db = new DatabaseSync(":memory:") as unknown as SqliteLike;
  const said: string[] = [];
  const a = new PartyBudget("p1", new SqliteCostStore(db));
  a.hooks = { board: () => board(10), say: (_t, x) => said.push(x) };
  a.record({ usd: 8.5, agent: "studio", laneId: "lane-combat", taskId: "P-01", what: "P-01: Add the dash" });
  a.raise(12);
  assert.equal(said.filter((s) => /Heads up/.test(s)).length, 1);
  const b = new PartyBudget("p1", new SqliteCostStore(db));
  b.hooks = { board: () => board(10), say: (_t, x) => said.push(x) };
  assert.equal(b.budgetUsd(), 12, "the raised budget is kept");
  assert.equal(b.spentUsd(), 8.5);
  assert.deepEqual(new SqliteCostStore(db).list("p1").map((e) => [e.taskId, e.laneId, e.usd, e.what]), [["P-01", "lane-combat", 8.5, "P-01: Add the dash"]]);
  b.record({ usd: 0.1, agent: "buddy" });
  assert.equal(said.filter((s) => /Heads up/.test(s)).length, 1, "no repeat after a restart");
  assert.deepEqual(new SqliteCostStore(db).list("other"), []);
});

test("cost asks: a yes starts the job; not now keeps it waiting; only the host answers", async () => {
  const { b } = meter(10);
  const { id, answer } = b.ask({ what: "Build 6 tasks", usd: 6, jobs: 6 });
  let yes: boolean | undefined;
  void answer.then((v) => (yes = v));
  assert.equal(b.asksFor("m-host").length, 1);
  assert.deepEqual(b.answer(id, "m-ben", true), { ok: false, error: "only the host answers this question" });
  assert.deepEqual(b.answer(id, "m-host", false), { ok: true });
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(yes, undefined, "not now: still waiting");
  assert.equal(b.view().asks[0].held, true);
  assert.deepEqual(b.answer(id, "m-host", true), { ok: true });
  assert.equal(await answer, true);
  assert.equal(b.view().asks.length, 0);
  assert.equal(b.answer(id, "m-host", true).ok, false);
  const c = b.ask({ what: "x", usd: 3, jobs: 1 });
  b.cancel(c.id);
  assert.equal(await c.answer, false);
});

test("the cost scope charges model calls to their party, agent, member and lane", async () => {
  budgets.reset();
  const quiet = setUnscopedWarning(() => undefined);
  recordSpend(1); // no scope: the global bucket (T-32c), not this party
  await withCost({ partyId: "p9", agent: "buddy", memberId: "m-ben" }, async () => {
    await new Promise((r) => setTimeout(r, 1));
    recordSpend(0.25, "chat");
    await withCost({ agent: "director" }, async () => recordSpend(0.5));
  });
  withCost({ agent: "producer" }, () => recordSpend(9)); // no party: the global bucket (T-32c), not this party
  setUnscopedWarning(quiet);
  assert.equal(budgets.party(GLOBAL_PARTY).spentUsd(), 10);
  const v = budgets.party("p9").view();
  assert.equal(v.spentUsd, 0.75);
  assert.deepEqual(v.recent.map((r) => [r.agent, r.usd, r.memberId ?? null]).reverse(), [["buddy", 0.25, "m-ben"], ["director", 0.5, "m-ben"]]);
});

test("metered harness runs store their cost once per task, however often they are wrapped", async () => {
  budgets.reset();
  const inner = meteredRunner(async (_c: { laneId: string; taskId: string; task: string }) => ({ status: "passed", cost: { usd: 1.25 } }));
  const outer = meteredRunner(async (c: { laneId: string; taskId: string; task: string }) => inner(c), "p7");
  await outer({ laneId: "lane-combat", taskId: "P-01", task: "P-01: Add the dash" });
  await withCost({ partyId: "p7", agent: "callout" }, () => inner({ laneId: "lane-world", taskId: "co-1", task: "Make the slime slower" }));
  const v = budgets.party("p7").view();
  assert.equal(v.spentUsd, 2.5);
  assert.deepEqual(v.perLane.map((l) => [l.laneId, l.usd, l.tasks]), [["lane-combat", 1.25, 1], ["lane-world", 1.25, 1]]);
  assert.deepEqual(v.perAgent.map((a) => a.agent), ["studio"]);
});

test("admitted runs wait at 100% and start after the raise", async () => {
  budgets.reset();
  const b = budgets.party("p8");
  b.hooks = { board: () => board(1) };
  b.record({ usd: 1, agent: "studio" });
  const ran: string[] = [];
  const waited: string[] = [];
  const run = admitted(async (c: { taskId: string; task: string }) => void ran.push(c.taskId), "p8", (c) => waited.push(c.taskId));
  const p = run({ taskId: "P-04", task: "P-04: Win screen" });
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(ran, []);
  assert.deepEqual(waited, ["P-04"]);
  b.raise(3);
  await p;
  assert.deepEqual(ran, ["P-04"]);
});

test("big jobs: an estimate over $2 or 4+ paid tasks asks; free dry runs never do", () => {
  budgets.reset();
  assert.equal(budgets.isBig(0, 12), false);
  assert.equal(budgets.isBig(1, 1), false);
  assert.equal(budgets.isBig(2, 1), true);
  assert.equal(budgets.isBig(0.4, 4), true);
});

test("T-48 words: reset date, build time", () => {
  assert.equal(resetDate(Date.UTC(2026, 11, 17)), "January 1");
  assert.equal(resetDate(Date.UTC(2027, 1, 3)), "March 1");
  assert.equal(buildMinutes(12, 3), 20);
  assert.equal(buildMinutes(1), 5);
  assert.equal(aboutTime(20), "about 20 minutes");
  assert.equal(aboutTime(60), "about an hour");
  assert.equal(aboutTime(150), "about 3 hours");
});
