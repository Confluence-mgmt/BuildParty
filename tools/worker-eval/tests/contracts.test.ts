// T-95: the plan-time contracts of the eval tasks, the contract check's rules
// and the acceptance bar (dry: no Godot, fake scenario runs).
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parseContract } from "../../../server/gates/src/contract.ts";
import { checkTask, contractProblems, inputActions, type ScenarioRun } from "../src/contracts.ts";
import { agreement } from "../src/metrics.ts";
import { loadTasks } from "../src/tasks.ts";
import type { VerifierResult } from "../src/verify.ts";
import { barProblems, exportSet, MANIFEST, type SetManifest } from "../src/wrongset.ts";

test("every eval task has a valid plan-time contract with a promise and checks", () => {
  const tasks = loadTasks();
  assert.equal(tasks.length, 26);
  for (const t of tasks) {
    assert.ok(t.contract, `${t.id} has no contract.json`);
    const c = parseContract(JSON.parse(readFileSync(t.contract!, "utf8")));
    assert.ok(c.ok, `${t.id}: ${!c.ok && c.error}`);
    if (c.ok) assert.ok(c.contract.scenarios.every((s) => s.expect.length >= 1));
  }
});

test("contractProblems: must fail on the base (a new key's action may keep it from running there), must pass on the correct attempt", () => {
  const pass: ScenarioRun = { ok: true, failed: [] };
  const fail: ScenarioRun = { ok: false, failed: ["lives: 3 eq 5"] };
  const crash: ScenarioRun = { ok: false, failed: [], error: "The game did not start: exit code 4." };
  assert.deepEqual(contractProblems([fail], [pass]), []);
  assert.match(contractProblems([pass], [pass])[0], /passes on the unchanged game/);
  assert.match(contractProblems([crash], [pass])[0], /did not run on the unchanged game/);
  assert.deepEqual(contractProblems([crash], [pass], [["dash"]]), [], "pressing the new dash action can't run on the base");
  assert.match(contractProblems([fail, pass], [pass, fail]).join(" "), /scenario 2 fails on the correct attempt/);
  assert.deepEqual(contractProblems([fail, pass], [pass, pass]), [], "one failing scenario on the base is enough");
});

test("inputActions: reads the [input] section only", () => {
  const p = '[application]\nrun/main_scene="x"\n\n[input]\n\nmove_left={\n"deadzone": 0.5\n}\njump={\n}\n\n[rendering]\nfoo=1\n';
  assert.deepEqual([...inputActions(p)].sort(), ["jump", "move_left"]);
});

test("checkTask: base and correct attempt each run every scenario; problems come from the rule", async () => {
  const [t] = loadTasks(["brario-more-lives"]);
  const seen: string[] = [];
  const run = async (game: string) => {
    seen.push(game.includes("/reference/") ? "reference" : "base");
    return game.includes("/reference/") ? { ok: true, failed: [] } : { ok: false, failed: ["x"] };
  };
  const c = await checkTask(t, run, mkdtempSync(join(tmpdir(), "bp-cc-")));
  assert.deepEqual(c.problems, []);
  assert.deepEqual(seen, ["base", "reference"]);
});

test("wrong-set export hands each task's contract to the gates (gate-input.json), or none with contracts off", async () => {
  const verdict = (pass: boolean): VerifierResult => ({ pass, reason: "", passed: 1, failed: pass ? 0 : 1, results: [], exit: 0, timedOut: false, errors: [], ms: 1 });
  const fake = async (_t: unknown, game: string) => verdict(game.includes("/attempt-1/"));
  for (const contracts of [true, false]) {
    const out = mkdtempSync(join(tmpdir(), "bp-set-contract-"));
    assert.equal(await exportSet({ out, tasks: ["brario-more-lives"], attempts: ["reference", "partial-", "wrong-target-"], verify: fake, log: () => {}, contracts }), 0);
    const m = JSON.parse(readFileSync(join(out, MANIFEST), "utf8")) as SetManifest;
    assert.equal(m.entries.length, 3);
    const gi = JSON.parse(readFileSync(join(out, "brario-more-lives/harness/attempt-2/bundle/gate-input.json"), "utf8"));
    if (contracts) assert.equal(gi.contract.promise, JSON.parse(readFileSync(loadTasks(["brario-more-lives"])[0].contract!, "utf8")).promise);
    else assert.equal(gi.contract, undefined);
  }
});

test("the acceptance bar: recall 100% and precision at least 95%, every attempt replayed", () => {
  const score = (tp: number, fp: number, fn: number, tn: number, notReplayed: string[] = []) => ({
    gates: agreement([...Array(tp).fill([true, true]), ...Array(fp).fill([true, false]), ...Array(fn).fill([false, true]), ...Array(tn).fill([false, false])].map(([p, a]) => ({ predicted: p, actual: a }))),
    notReplayed,
  });
  assert.deepEqual(barProblems(score(26, 0, 0, 38)), []);
  assert.deepEqual(barProblems(score(26, 1, 0, 37)), [], "26 of 27 = 96%");
  assert.match(barProblems(score(26, 2, 0, 36)).join(), /precision 93%/);
  assert.match(barProblems(score(25, 0, 1, 38)).join(), /recall 96%/);
  assert.match(barProblems(score(0, 0, 0, 38)).join(), /recall n\/a/, "nothing accepted never meets the bar");
  assert.match(barProblems(score(26, 0, 0, 38, ["a/b"])).join(), /1 attempt\(s\) not replayed/);
  assert.match(barProblems(score(26, 38, 0, 0)).join(), /precision 41%/, "today's gates without contracts (T-92)");
});
