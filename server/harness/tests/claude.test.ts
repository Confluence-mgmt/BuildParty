// The model-backed roles with the SDKs replaced by recorders: checks what we
// send (models, caps, tools, no code to the judge) without an API key.
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { ClaudeJudge, ClaudeLead, ClaudeWorker, lastJsonObject, leadPlan, OUTPUT_TOOL, PLAN_TAIL_CHARS, type JudgeClient, type QueryFn } from "../src/claude.ts";
import { PNG_1PX } from "../src/fake.ts";

type Captured = { prompt: string; options: Record<string, any> };

function fakeQuery(result: Record<string, unknown>, seen: Captured[]): QueryFn {
  return ((params: Captured) => {
    seen.push(params);
    return (async function* () {
      yield { type: "result", num_turns: 4, total_cost_usd: 0.12, ...result };
    })();
  }) as unknown as QueryFn;
}

const plan = { summary: "s", steps: ["a"], acceptance: ["sprite is red"] };

test("lead: Opus, read-only tools, structured plan, caller criteria kept", async () => {
  const seen: Captured[] = [];
  const lead = new ClaudeLead(10, 0.5, fakeQuery({ subtype: "success", result: "", structured_output: { ...plan, acceptance: ["x"] } }, seen));
  const r = await lead.plan({ task: "t", gameDir: "/g", acceptance: ["sprite is red"] });
  const o = seen[0].options;
  assert.equal(o.model, "claude-opus-5-5");
  assert.deepEqual(o.tools, ["Read", "Glob", "Grep"]);
  assert.equal(o.maxTurns, 10);
  assert.equal(o.maxBudgetUsd, 0.5);
  assert.equal(o.outputFormat.type, "json_schema");
  // Claude Code rejects Zod's draft 2020-12 `$schema` tag (first live run failed on it).
  assert.equal("$schema" in o.outputFormat.schema, false, "no $schema tag in the SDK output schema");
  assert.equal(o.outputFormat.schema.type, "object");
  assert.deepEqual(o.settingSources, []);
  assert.deepEqual(r.plan.acceptance, ["sprite is red", "x"]);
  const sig = { signal: new AbortController().signal };
  assert.equal((await o.canUseTool("Read", { file_path: "/root/.ssh/id_rsa" }, sig)).behavior, "deny");
  assert.equal((await o.canUseTool("Read", { file_path: "/g/main.tscn" }, sig)).behavior, "allow");
  assert.equal((await o.canUseTool("Write", { file_path: "/g/main.tscn" }, sig)).behavior, "deny");
  const h = await o.hooks.PreToolUse[0].hooks[0]({ hook_event_name: "PreToolUse", tool_name: "Grep", tool_input: { pattern: "KEY", path: "/home" } }, "id", sig);
  assert.equal(h.hookSpecificOutput.permissionDecision, "deny");
  assert.deepEqual(r.usage, { costUsd: 0.12, turns: 4 });
});

test("lead: the SDK's StructuredOutput tool is allowed (first live run: success with no plan)", async () => {
  const seen: Captured[] = [];
  const lead = new ClaudeLead(10, 0.5, fakeQuery({ subtype: "success", result: "", structured_output: plan }, seen));
  await lead.plan({ task: "t", gameDir: "/g" });
  const o = seen[0].options;
  const sig = { signal: new AbortController().signal };
  assert.equal(OUTPUT_TOOL, "StructuredOutput");
  assert.equal((await o.canUseTool(OUTPUT_TOOL, plan, sig)).behavior, "allow");
  const h = await o.hooks.PreToolUse[0].hooks[0]({ hook_event_name: "PreToolUse", tool_name: OUTPUT_TOOL, tool_input: plan }, "id", sig);
  assert.notEqual(h.hookSpecificOutput?.permissionDecision, "deny");
  assert.match(seen[0].prompt, /JSON object/);
  // Every other tool is still denied, by canUseTool and by the hook.
  for (const tool of ["Write", "Edit", "Bash", "WebFetch", "StructuredOutputX", "mcp__x__StructuredOutput"]) {
    assert.equal((await o.canUseTool(tool, { file_path: "/g/a.gd", command: "ls" }, sig)).behavior, "deny", tool);
    const d = await o.hooks.PreToolUse[0].hooks[0]({ hook_event_name: "PreToolUse", tool_name: tool, tool_input: { file_path: "/g/a.gd" } }, "id", sig);
    assert.equal(d.hookSpecificOutput.permissionDecision, "deny", tool);
  }
});

test("lead: no structured output falls back to the JSON in its reply", async () => {
  const text = "I read the project.\n\n```json\n" + JSON.stringify(plan) + "\n```";
  const lead = new ClaudeLead(10, 0.5, fakeQuery({ subtype: "success", result: text }, []));
  const r = await lead.plan({ task: "t", gameDir: "/g" });
  assert.deepEqual(r.plan, plan);
  // Bare JSON with braces inside strings, after other braces.
  const bare = `Notes {not json}. Plan: {"summary": "a {b} c", "steps": ["x \\"}\\" y"], "acceptance": ["z"]}`;
  assert.deepEqual(lastJsonObject(bare), { summary: "a {b} c", steps: ['x "}" y'], acceptance: ["z"] });
  assert.deepEqual(leadPlan(undefined, bare).acceptance, ["z"]);
  assert.throws(() => leadPlan(undefined, "I could not decide."), /lead returned no plan/);
  assert.throws(() => leadPlan(undefined, '{"summary": 1}'));
  assert.equal(lastJsonObject("{"), undefined);
  // Plan in an earlier fenced block, then a quoted file: the plan wins.
  const quoted = "```json\n" + JSON.stringify(plan) + "\n```\nThe project file:\n```json\n{\"name\": \"x\"}\n```";
  assert.deepEqual(leadPlan(undefined, quoted), plan);
  // Bare plan, then a fenced non-plan object: the bare pass still runs.
  const mixed = `Plan: ${JSON.stringify(plan)}\nConfig seen:\n\`\`\`json\n{"a": 1}\n\`\`\``;
  assert.deepEqual(leadPlan(undefined, mixed), plan);
  // A stray "{" in prose before the plan.
  assert.deepEqual(leadPlan(undefined, `Use { carefully. ${JSON.stringify(plan)}`), plan);
  // A stray "{" and an odd quote in prose before the plan.
  assert.deepEqual(leadPlan(undefined, `Use { and "x\n${JSON.stringify(plan)}`), plan);
  // Prose with an odd double quote before the plan.
  assert.deepEqual(leadPlan(undefined, `The "main scene\n${JSON.stringify(plan)}`), plan);
});

test("lead: the reply scan is linear and only reads the tail", () => {
  const t0 = Date.now();
  assert.equal(lastJsonObject("{".repeat(200_000)), undefined);
  assert.equal(lastJsonObject('{"'.repeat(100_000)), undefined);
  assert.equal(lastJsonObject("{}".repeat(100_000)), undefined);
  assert.equal(lastJsonObject("{".repeat(15_000) + "}".repeat(15_000)), undefined);
  assert.ok(Date.now() - t0 < 2000, `took ${Date.now() - t0} ms`);
  // A plan before the last PLAN_TAIL_CHARS characters is not searched.
  assert.equal(lastJsonObject(JSON.stringify(plan) + " ".repeat(PLAN_TAIL_CHARS)), undefined);
  assert.deepEqual(lastJsonObject(" ".repeat(PLAN_TAIL_CHARS) + JSON.stringify(plan)), plan);
});

test("worker: Sonnet, caps passed to the SDK, no shell, guard denies writes outside the copy", async () => {
  const seen: Captured[] = [];
  const logs: string[] = [];
  const copy = mkdtempSync(join(tmpdir(), "bp-copy-"));
  const w = new ClaudeWorker(fakeQuery({ subtype: "error_max_turns" }, seen));
  const out = await w.run({ task: "t", plan, copyDir: copy, attempt: 2, feedback: "checks failed", caps: { maxTurns: 7, maxUsd: 0.3 }, log: (l) => logs.push(l) });
  const o = seen[0].options;
  assert.equal(o.model, "claude-sonnet-5-5");
  assert.equal(o.cwd, copy);
  assert.equal(o.maxTurns, 7);
  assert.equal(o.maxBudgetUsd, 0.3);
  assert.ok(!o.tools.includes("Bash"));
  assert.match(seen[0].prompt, /checks failed/);
  assert.equal(out.stop, "max_turns");
  const sig = { signal: new AbortController().signal };
  assert.equal((await o.canUseTool("Write", { file_path: "/etc/x" }, sig)).behavior, "deny");
  assert.equal((await o.canUseTool("Write", { file_path: join(copy, "a.gd") }, sig)).behavior, "allow");
  assert.equal((await o.canUseTool("Bash", { command: "ls" }, sig)).behavior, "deny");
  const hook = o.hooks.PreToolUse[0].hooks[0];
  const h = await hook({ hook_event_name: "PreToolUse", tool_name: "Edit", tool_input: { file_path: "/tmp/elsewhere.gd" } }, "id", sig);
  assert.equal(h.hookSpecificOutput.permissionDecision, "deny");
  assert.ok(logs.some((l) => l.includes("[guard] DENY")));
});

test("judge: Opus, screenshots as images, structured verdict, refusal fails closed", async () => {
  const shot = join(mkdtempSync(join(tmpdir(), "bp-shot-")), "s.png");
  writeFileSync(shot, Buffer.from(PNG_1PX, "base64"));
  const calls: any[] = [];
  const parsed = { criteria: [{ criterion: "sprite is red", pass: true, reason: "red" }], pass: true, score: 12, reasons: ["ok"] };
  const client = {
    parse: async (req: any) => {
      calls.push(req);
      return { stop_reason: "end_turn", parsed_output: parsed, usage: { input_tokens: 1000, output_tokens: 100 } };
    },
  } as unknown as JudgeClient;
  const r = await new ClaudeJudge(client).judge({ task: "t", acceptance: ["sprite is red"], screenshots: [shot], runLog: "PASS import.sh" });
  const req = calls[0];
  assert.equal(req.model, "claude-opus-5-5");
  assert.equal(req.messages[0].content[0].type, "image");
  assert.equal(req.output_config.format.type, "json_schema");
  assert.equal(r.verdict.pass, true);
  assert.equal(r.verdict.score, 10, "score clamped to 0..10");
  assert.ok(r.usage.costUsd > 0);

  const refusing = { parse: async () => ({ stop_reason: "refusal", parsed_output: null, usage: { input_tokens: 1, output_tokens: 1 } }) } as unknown as JudgeClient;
  const v = await new ClaudeJudge(refusing).judge({ task: "t", acceptance: ["a"], screenshots: [shot], runLog: "" });
  assert.equal(v.verdict.pass, false);
});
