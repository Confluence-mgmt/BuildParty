// T-95 blind contracts (dry: a fake writer and measure, no model, no Godot):
// what the writer is given, the cap, and that the set export then uses only
// the blind contracts.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { ContractWriterInput } from "../../../server/harness/src/contractwriter.ts";
import { spreadByBase, writeContracts, type WriteFn } from "../src/blind.ts";
import { acceptanceLines, loadTasks } from "../src/tasks.ts";
import type { VerifierResult } from "../src/verify.ts";
import { exportSet } from "../src/wrongset.ts";

const CONTRACT = {
  version: 1, promise: "lives start at 5",
  scenarios: [{ version: 1, duration_ms: 500, inputs: [], expect: [{ label: "5 lives", subject: "node", path: "/root/GameManager", property: "lives", t_ms: 100, op: "eq", value: 5 }] }],
};

const fakePrepare = (_t: unknown, dest: string) => (mkdirSync(dest, { recursive: true }), writeFileSync(join(dest, "project.godot"), "config_version=5\n"), dest);

test("spreadByBase: one task of each base in turn", () => {
  const order = spreadByBase(loadTasks()).slice(0, 5).map((t) => t.base);
  assert.equal(new Set(order).size, 5, order.join(", "));
});

test("writeContracts: the writer sees the unchanged game, the request and acceptance only; valid contracts are written", async () => {
  const out = mkdtempSync(join(tmpdir(), "bp-blind-"));
  const seen: ContractWriterInput[] = [];
  const write: WriteFn = async (i) => {
    seen.push(i);
    assert.ok(existsSync(join(i.gameDir, "project.godot")), "the unchanged game is prepared before the writer runs");
    await i.measure(CONTRACT.scenarios[0] as never, 1);
    return i.task.includes("lives") ? { contract: CONTRACT as never, usage: { costUsd: 0.2, turns: 5 }, measures: 1 } : { error: "invalid contract: x", usage: { costUsd: 0.1, turns: 3 }, measures: 0 };
  };
  let measured = 0;
  const tasks = loadTasks(["brario-more-lives", "plat-coin-value"]);
  const r = await writeContracts({ tasks, out, capUsd: 5, write, prepare: fakePrepare, measureFor: async () => async () => (measured++, { ok: false, results: [], errors: [] }), log: () => {} });
  assert.equal(measured, 2);
  assert.equal(r.costUsd.toFixed(2), "0.30");
  for (const i of seen) {
    assert.doesNotMatch(i.gameDir, /attempts|reference/);
    const t = tasks.find((x) => x.request === i.task)!;
    assert.deepEqual(i.acceptance, acceptanceLines(t), "the same lines the lead gets");
    assert.doesNotMatch(JSON.stringify(i), /flaw|wrong-value|changes\.diff/);
  }
  assert.equal(JSON.parse(readFileSync(join(out, "brario-more-lives/contract.json"), "utf8")).promise, "lives start at 5");
  assert.equal(existsSync(join(out, "plat-coin-value/contract.json")), false);
  assert.match(JSON.parse(readFileSync(join(out, "plat-coin-value/result.json"), "utf8")).error, /invalid contract/);
  assert.equal(existsSync(join(out, ".work")), false, "scratch games are removed");
});

test("writeContracts: the cap is never crossed, calls in flight included", async () => {
  const out = mkdtempSync(join(tmpdir(), "bp-blind-cap-"));
  const write: WriteFn = async () => (await new Promise((r) => setTimeout(r, 5)), { contract: CONTRACT as never, usage: { costUsd: 0.3, turns: 5 }, measures: 0 });
  const r = await writeContracts({ tasks: loadTasks().slice(0, 8), out, capUsd: 1, jobs: 4, estUsd: 0.3, write, prepare: fakePrepare, measureFor: async () => async () => ({ ok: false, results: [], errors: [] }), log: () => {} });
  assert.ok(r.costUsd <= 1, `spent ${r.costUsd}`);
  assert.equal(r.rows.filter((x) => x.ok).length, 3);
  assert.equal(r.rows.filter((x) => /cap/.test(x.error ?? "")).length, 5);
});

test("wrong-set --contracts-dir: the blind contract when there is one, none otherwise (never the hand-written one)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "bp-blind-set-"));
  mkdirSync(join(dir, "contracts", "brario-more-lives"), { recursive: true });
  writeFileSync(join(dir, "contracts", "brario-more-lives", "contract.json"), JSON.stringify(CONTRACT));
  const verdict = (pass: boolean): VerifierResult => ({ pass, reason: "", passed: 1, failed: pass ? 0 : 1, results: [], exit: 0, timedOut: false, errors: [], ms: 1 });
  const fake = async (_t: unknown, game: string) => verdict(game.includes("/attempt-1/"));
  const out = join(dir, "set");
  assert.equal(await exportSet({ out, tasks: ["brario-more-lives", "brario-fix-coins"], verify: fake, log: () => {}, contractsDir: join(dir, "contracts") }), 0);
  const gi = (t: string) => JSON.parse(readFileSync(join(out, t, "harness/attempt-2/bundle/gate-input.json"), "utf8"));
  assert.equal(gi("brario-more-lives").contract.promise, "lives start at 5");
  assert.equal(gi("brario-fix-coins").contract, undefined, "no blind contract: none, not the task's own");
});

test("writeContracts: a task waits for calls in flight instead of giving up while they may still fit (smoke run 50456092279 skipped 24 tasks)", async () => {
  const out = mkdtempSync(join(tmpdir(), "bp-blind-wait-"));
  const write: WriteFn = async () => (await new Promise((r) => setTimeout(r, 5)), { contract: CONTRACT as never, usage: { costUsd: 0.1, turns: 5 }, measures: 0 });
  const r = await writeContracts({ tasks: loadTasks().slice(0, 6), out, capUsd: 0.6, jobs: 2, estUsd: 0.3, write, prepare: fakePrepare, measureFor: async () => async () => ({ ok: false, results: [], errors: [] }), log: () => {} });
  const n = r.rows.filter((x) => x.ok).length;
  assert.ok(n >= 5, `0.1 each: at least five fit under 0.6 once the estimate is known (got ${n})`);
  assert.ok(r.costUsd <= 0.6);
});

test("writeContracts: with a per-task budget, a cheap first task never lowers the reservation below it (review of PR 130)", async () => {
  const out = mkdtempSync(join(tmpdir(), "bp-blind-floor-"));
  let n = 0;
  // The first call is cheap, the rest spend their whole budget (0.45).
  const write: WriteFn = async () => (await new Promise((r) => setTimeout(r, 5)), { contract: CONTRACT as never, usage: { costUsd: n++ === 0 ? 0.02 : 0.45, turns: 5 }, measures: 0 });
  const r = await writeContracts({ tasks: loadTasks().slice(0, 10), out, capUsd: 1.5, jobs: 3, maxTaskUsd: 0.45, write, prepare: fakePrepare, measureFor: async () => async () => ({ ok: false, results: [], errors: [] }), log: () => {} });
  assert.ok(r.costUsd <= 1.5 + 1e-9, `spent ${r.costUsd} of 1.5`);
});
