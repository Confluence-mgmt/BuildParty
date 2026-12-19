// T-95: the contract writer with the Agent SDK replaced by a recorder (no
// model, no Godot): what it is given, what it may use, how its contract is
// read, and the measure tool's rules.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { QueryFn } from "../src/claude.ts";
import { ClaudeContractWriter, contractFrom, contractPrompt, MAX_MEASURES, MEASURE_TOOL, measureCall, type MeasureFn } from "../src/contractwriter.ts";

type Captured = { prompt: string; options: Record<string, any> };

const SCENARIO = {
  version: 1, duration_ms: 1000, inputs: [{ t_ms: 100, key: "Shift", pressed: true }, { t_ms: 600, key: "Shift", pressed: false }],
  expect: [{ label: "faster", subject: "player", property: "velocity:x", from_ms: 100, to_ms: 900, reduce: "max", op: "ge", value: 300 }],
};
const CONTRACT = { version: 1, promise: "the hero dashes on Shift", scenarios: [SCENARIO] };

function fakeQuery(result: Record<string, unknown>, seen: Captured[]): QueryFn {
  return ((params: Captured) => {
    seen.push(params);
    return (async function* () {
      yield { type: "result", num_turns: 6, total_cost_usd: 0.21, ...result };
    })();
  }) as unknown as QueryFn;
}

const noMeasure: MeasureFn = async () => ({ ok: false, results: [], errors: [] });

test("contract writer: Opus, read-only on the unchanged game plus measure, structured contract, usage", async () => {
  const seen: Captured[] = [];
  const w = new ClaudeContractWriter(12, 0.4, fakeQuery({ subtype: "success", result: "", structured_output: CONTRACT }, seen));
  const r = await w.write({ gameDir: "/g", task: "add a dash on Shift", acceptance: ["dash is fast"], measure: noMeasure });
  assert.equal(r.error, undefined);
  assert.equal(r.contract?.promise, "the hero dashes on Shift");
  assert.deepEqual(r.usage, { costUsd: 0.21, turns: 6 });
  const o = seen[0].options;
  assert.equal(o.model, "claude-opus-5-5");
  assert.equal(o.cwd, "/g");
  assert.deepEqual(o.tools, ["Read", "Glob", "Grep"]);
  assert.deepEqual(o.allowedTools, [MEASURE_TOOL]);
  assert.equal(o.maxTurns, 12);
  assert.equal(o.maxBudgetUsd, 0.4);
  assert.equal(o.outputFormat.type, "json_schema");
  assert.equal("$schema" in o.outputFormat.schema, false);
  assert.deepEqual(o.settingSources, []);
  const sig = { signal: new AbortController().signal };
  assert.equal((await o.canUseTool("Read", { file_path: "/g/kit/player.gd" }, sig)).behavior, "allow");
  assert.equal((await o.canUseTool("Read", { file_path: "/evals/worker/tasks/x/attempts/reference/changes.diff" }, sig)).behavior, "deny", "nothing outside the game");
  for (const t of ["Write", "Edit", "Bash", "WebFetch"]) assert.equal((await o.canUseTool(t, {}, sig)).behavior, "deny", t);
  assert.equal((await o.canUseTool(MEASURE_TOOL, { scenario: {} }, sig)).behavior, "allow");
  const h = await o.hooks.PreToolUse[0].hooks[0]({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command: "ls" } }, "id", sig);
  assert.equal(h.hookSpecificOutput.permissionDecision, "deny");
});

test("contract writer: the prompt holds the request and acceptance only", () => {
  const p = contractPrompt({ task: "make coins worth 2", acceptance: ["one coin adds 2"] });
  assert.match(p, /Request: make coins worth 2/);
  assert.match(p, /- one coin adds 2/);
  assert.doesNotMatch(p, /reference|flaw|attempt/i);
});

test("contract writer: invalid output, text fallback and a stopped session give an error, not a contract", async () => {
  assert.equal(contractFrom(undefined, `here it is ${JSON.stringify(CONTRACT)}`).contract?.scenarios.length, 1);
  assert.match(contractFrom({ version: 1, promise: "x", scenarios: [] }, "").error ?? "", /invalid contract/);
  assert.match(contractFrom(undefined, "no json").error ?? "", /no contract/);
  const w = new ClaudeContractWriter(12, 0.4, fakeQuery({ subtype: "error_max_budget_usd" }, []));
  const r = await w.write({ gameDir: "/g", task: "t", measure: noMeasure });
  assert.equal(r.contract, undefined);
  assert.match(r.error ?? "", /error_max_budget_usd/);
  assert.equal(r.usage.costUsd, 0.21, "spend is still reported");
});

test("measure tool: validates the scenario, runs it, counts runs and stops at the cap", async () => {
  const runs: unknown[] = [];
  const m: MeasureFn = async (s) => (runs.push(s), { ok: false, results: [{ label: "faster", ok: false, detail: "max 200 ge 300" }], errors: [] });
  const bad = await measureCall(m, { version: 1, duration_ms: 1000, inputs: [{ t_ms: 0, pressed: true }], expect: [] }, 1);
  assert.equal(bad.counted, false);
  assert.match(bad.text, /not a valid scenario/);
  const ok = await measureCall(m, SCENARIO, 1);
  assert.equal(ok.counted, true);
  assert.match(ok.text, /max 200 ge 300/);
  assert.match(ok.text, new RegExp(`"runsLeft": ${MAX_MEASURES - 1}`));
  const over = await measureCall(m, SCENARIO, MAX_MEASURES + 1);
  assert.equal(over.counted, false);
  assert.match(over.text, /write the contract now/);
  assert.equal(runs.length, 1);
  const boom = await measureCall(async () => { throw new Error("godot gone"); }, SCENARIO, 2);
  assert.match(boom.text, /measure failed: godot gone/);
});
