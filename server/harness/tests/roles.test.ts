// T-53: specialist role profiles, dry. The lead's plan names a role; the
// worker loads that profile and its tools; anything else falls back to the
// generic worker. The SDK is replaced by a recorder: no API key, $0.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { AGENTS_DIR, loadAgent, SPECIALIST_ROLES } from "../src/agents.ts";
import { ClaudeLead, ClaudeWorker, leadPlan, type QueryFn } from "../src/claude.ts";
import { ASSET_SERVER, ASSET_TOOLS, assetServer, GENERIC_ROLE, leadRoleBlock, resolveRole, roleChoices, roleSetup, type WorkerAssetTools } from "../src/roles.ts";
import type { Plan, WorkerInput } from "../src/types.ts";

type Captured = { prompt: string; options: Record<string, any> };

function fakeQuery(result: Record<string, unknown>, seen: Captured[]): QueryFn {
  return ((params: Captured) => {
    seen.push(params);
    return (async function* () {
      yield { type: "result", num_turns: 2, total_cost_usd: 0.01, ...result };
    })();
  }) as unknown as QueryFn;
}

const ON = { BP_ROLES: "1" } as NodeJS.ProcessEnv;
const OFF = {} as NodeJS.ProcessEnv;
const basePlan: Plan = { summary: "s", steps: ["a"], acceptance: ["the demo shows it"] };

function workerInput(plan: Plan, lines: string[] = []): WorkerInput {
  return { task: "t", plan, copyDir: mkdtempSync(join(tmpdir(), "roles-")), attempt: 1, caps: { maxTurns: 5, maxUsd: 0.1 }, log: (l) => lines.push(l) };
}

const noAssets = async (): Promise<WorkerAssetTools> => {
  throw new Error("catalog must not open in this test");
};

test("a plan with a level task loads the level-designer profile and its tools", async () => {
  const seen: Captured[] = [];
  const lines: string[] = [];
  const w = new ClaudeWorker(fakeQuery({ subtype: "success", result: "done" }, seen), { env: ON, assets: noAssets });
  await w.run(workerInput({ ...basePlan, role: "level-designer" }, lines));
  const o = seen[0].options;
  assert.match(o.systemPrompt, /Specialist: Level Designer/);
  assert.match(o.systemPrompt, /reachability/);
  // It builds on the generic worker: the finish rule and demo format are still there.
  assert.match(o.systemPrompt, /# Gameplay programmer/);
  assert.match(o.systemPrompt, /<skill name="game-feel">/);
  assert.equal(o.model, "claude-sonnet-5-5");
  // Level work needs no extra tools: no asset server, no asset tools.
  assert.equal(o.mcpServers?.[ASSET_SERVER], undefined);
  for (const t of ASSET_TOOLS) assert.ok(!(o.allowedTools ?? []).includes(t));
  assert.ok(lines.includes("[worker] role level-designer"), lines.join("\n"));
});

test("an asset task gets the asset tools", async () => {
  const seen: Captured[] = [];
  const w = new ClaudeWorker(fakeQuery({ subtype: "success", result: "done" }, seen), { env: ON, assets: noAssets });
  await w.run(workerInput({ ...basePlan, role: "asset-scout" }));
  const o = seen[0].options;
  assert.match(o.systemPrompt, /Specialist: Asset Scout/);
  assert.ok(o.mcpServers[ASSET_SERVER], "asset MCP server attached");
  assert.deepEqual([...ASSET_TOOLS].filter((t) => o.allowedTools.includes(t)), [...ASSET_TOOLS]);
  // The guard lets the asset tools through (they take ids, not paths) and still guards files.
  const sig = { signal: new AbortController().signal };
  assert.equal((await o.canUseTool(ASSET_TOOLS[0], { query: "crate" }, sig)).behavior, "allow");
  assert.equal((await o.canUseTool("Read", { file_path: "/root/.ssh/id_rsa" }, sig)).behavior, "deny");
  // The audio designer gets them too (library sounds).
  assert.deepEqual(roleSetup({ role: "audio-designer" }, "/g", { env: ON, assets: noAssets }).tools, [...ASSET_TOOLS]);
});

test("a plan with no role falls back to generic", async () => {
  for (const [plan, env] of [
    [basePlan, ON],
    [{ ...basePlan, role: "" }, ON],
    [{ ...basePlan, role: "game-designer" }, ON], // folded into the lead, not a worker
    [{ ...basePlan, role: "level-designer" }, OFF], // profiles are off by default
  ] as const) {
    const seen: Captured[] = [];
    const w = new ClaudeWorker(fakeQuery({ subtype: "success", result: "done" }, seen), { env, assets: noAssets });
    await w.run(workerInput(plan as Plan));
    const o = seen[0].options;
    assert.equal(o.systemPrompt, loadAgent(GENERIC_ROLE).prompt, `plan role ${JSON.stringify((plan as Plan).role)}`);
    assert.equal(o.mcpServers, undefined);
    assert.equal(o.allowedTools, undefined);
  }
  assert.match(resolveRole({ role: "level-designer" }, OFF).why, /BP_ROLES is off/);
  assert.match(resolveRole({ role: "wizard" }, ON).why, /unknown role/);
});

test("lead: the role step is offered only with BP_ROLES=1, and its pick is kept", async () => {
  const off: Captured[] = [];
  const leadOff = new ClaudeLead(10, 0.5, fakeQuery({ subtype: "success", result: "", structured_output: { ...basePlan, role: "level-designer" } }, off), OFF);
  const a = await leadOff.plan({ task: "add platforms", gameDir: "/g" });
  assert.equal(a.plan.role, undefined, "off: a stray role is dropped");
  assert.doesNotMatch(off[0].prompt, /Role:/);
  assert.equal("role" in off[0].options.outputFormat.schema.properties, false, "off: the plan schema is unchanged");

  const on: Captured[] = [];
  const leadOn = new ClaudeLead(10, 0.5, fakeQuery({ subtype: "success", result: "", structured_output: { ...basePlan, role: "level-designer" } }, on), ON);
  const b = await leadOn.plan({ task: "add platforms", gameDir: "/g" });
  assert.equal(b.plan.role, "level-designer");
  assert.match(on[0].prompt, /Role: also return `role`/);
  for (const r of SPECIALIST_ROLES) assert.match(on[0].prompt, new RegExp(`\`${r}\``));
  assert.match(on[0].prompt, /game designer/, "Game Designer is folded into the lead");
  assert.ok("role" in on[0].options.outputFormat.schema.properties);
  // A role in a text plan is parsed too; a blank one is dropped.
  assert.equal(leadPlan(undefined, JSON.stringify({ ...basePlan, role: "audio-designer" })).role, "audio-designer");
  assert.equal("role" in leadPlan({ ...basePlan, role: "  " }, ""), false);
});

test("every profile has a checklist, required evidence, a lead hint and 3 dry example tasks", () => {
  const kits = new Set(["platformer", "arena", "open-world"]);
  const hints = new Map(roleChoices().map((c) => [c.role, c.when]));
  for (const role of SPECIALIST_ROLES) {
    const p = loadAgent(role);
    assert.equal(p.extends, GENERIC_ROLE, role);
    assert.deepEqual(p.missingSkills, [], `${role} skills all vendored`);
    assert.match(p.prompt, /## Checklist/, role);
    assert.match(p.prompt, /## Required evidence/, role);
    assert.ok((hints.get(role) ?? "").length > 40, `${role} has a when: hint for the lead`);
    const ex = JSON.parse(readFileSync(join(AGENTS_DIR, role, "examples.json"), "utf8")) as { kit: string; task: string; acceptance: string[] }[];
    assert.equal(ex.length, 3, `${role} has 3 example tasks`);
    for (const e of ex) {
      assert.ok(kits.has(e.kit), `${role}: kit ${e.kit}`);
      assert.ok(e.task.length > 10 && e.acceptance.length >= 1, `${role}: ${e.task}`);
    }
  }
  assert.equal(leadRoleBlock(OFF), "");
});

test("asset tools: import writes into the worker's copy and answers res:// paths; failures are tool errors", async () => {
  const copy = mkdtempSync(join(tmpdir(), "roles-copy-"));
  const calls: string[] = [];
  const fake: WorkerAssetTools = {
    search: async (q, f) => (calls.push(`search ${q} ${JSON.stringify(f)}`), { hits: [{ id: "kenney/crate" }] }),
    get: (id) => (id === "kenney/crate" ? { id } : undefined),
    import: async (id, dir) => {
      calls.push(`import ${id} ${dir}`);
      if (id === "fab/private") throw new Error("private-only asset");
      return { written: [join(dir, "assets/library/kenney/crates/crate.png")] };
    },
    recolour: async (id, dir, swaps) => {
      calls.push(`recolour ${id} ${dir} ${JSON.stringify(swaps)}`);
      return { written: [join(dir, "assets/library/kenney/crates/crate.recolour-0123abcd.png")], resPath: "res://assets/library/kenney/crates/crate.recolour-0123abcd.png" };
    },
  };
  const server = assetServer(copy, async () => fake);
  const tools = (server.instance as any)._registeredTools as Record<string, { handler: (a: unknown, x: unknown) => Promise<any> }>;
  const call = (name: string, args: unknown) => tools[name].handler(args, {});
  assert.match((await call("search", { query: "crate", kind: "2d" })).content[0].text, /kenney\/crate/);
  const imp = JSON.parse((await call("import", { id: "kenney/crate" })).content[0].text);
  assert.deepEqual(imp.written, ["res://assets/library/kenney/crates/crate.png"]);
  assert.ok(calls.includes(`import kenney/crate ${copy}`), "imports into the copy");
  const bad = await call("import", { id: "fab/private" });
  assert.equal(bad.isError, true);
  assert.match(bad.content[0].text, /private-only/);
  assert.match((await call("get", { id: "nope" })).content[0].text, /no asset nope/);
  // UI-8: recolour writes into the copy and answers res:// paths.
  const rec = JSON.parse((await call("recolour", { id: "kenney/crate", swaps: [{ from: "#b07a43", to: "#3366ff" }] })).content[0].text);
  assert.deepEqual(rec.written, ["res://assets/library/kenney/crates/crate.recolour-0123abcd.png"]);
  assert.ok(calls.includes(`recolour kenney/crate ${copy} [{"from":"#b07a43","to":"#3366ff"}]`));
});
