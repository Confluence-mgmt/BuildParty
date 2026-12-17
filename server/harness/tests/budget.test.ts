import assert from "node:assert/strict";
import { test } from "node:test";
import { Budget, DEFAULT_CAPS, overCaps } from "../src/budget.ts";

test("budget tracks spend and turns per role", () => {
  const b = new Budget();
  b.add("lead", { costUsd: 0.1, turns: 2 });
  b.add("worker", { costUsd: 0.4, turns: 10 });
  b.add("worker", { costUsd: 0.1, turns: 1 });
  assert.equal(b.spentUsd, 0.6);
  assert.equal(b.turns, 13);
  assert.deepEqual(b.byRole.worker, { costUsd: 0.5, turns: 11 });
  assert.deepEqual(b.caps, DEFAULT_CAPS);
});

test("worker caps never exceed what is left of the task budget", () => {
  const b = new Budget({ taskUsd: 1, taskTurns: 30, workerUsd: 0.8, workerTurns: 20 });
  assert.deepEqual(b.workerCaps(), { maxUsd: 0.8, maxTurns: 20 });
  b.add("worker", { costUsd: 0.7, turns: 25 });
  assert.deepEqual(b.workerCaps(), { maxUsd: 0.3, maxTurns: 5 });
  assert.equal(b.exhausted(), false);
  b.add("judge", { costUsd: 0.3, turns: 1 });
  assert.equal(b.exhausted(), true);
});

test("overCaps flags turn and spend overruns", () => {
  const caps = { maxTurns: 10, maxUsd: 1 };
  assert.equal(overCaps({ turns: 10, costUsd: 1 }, caps), undefined);
  assert.equal(overCaps({ turns: 11, costUsd: 0 }, caps), "max_turns");
  assert.equal(overCaps({ turns: 1, costUsd: 1.01 }, caps), "max_budget");
});

test("caps must be positive", () => {
  assert.throws(() => new Budget({ taskUsd: 0 }), /taskUsd/);
});
