/**
 * T-47: real mode end to end with mocked Anthropic clients (no key, $0).
 *
 * An approved lane task runs the REAL harness code path: ClaudeLead and
 * ClaudeWorker (Agent SDK query mocked), the T-07 gate pipeline with the
 * mutant check and ClaudeReviewer (Messages client mocked), the T-23 merge
 * queue and the T-20 live target. Only Godot is doubled (the build check and
 * the playtester the engine adapter would run in the sandbox; the gates'
 * real-Godot suites cover those). No stand-in module is imported on the real
 * path (a static import walk) or called (spies).
 *
 * Also: PartyAgents picks the real runner in real mode, paused mode parks
 * tasks with the host notice instead of crashing, and an exhausted allowance
 * parks a real task instead of failing it.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, test } from "node:test";
import { boardTaskId, HarnessAdapter, type HarnessCall, type HarnessOutcome } from "../../agents/producer/src/adapter.ts";
import type { PartyPlan } from "../../agents/producer/src/producer.ts";
import { FRIENDS, TestLink } from "../../agents/producer/tests/helpers.ts";
import { admitted, budgets } from "../../budget/src/registry.ts";
import { GatePipeline } from "../../gates/src/pipeline.ts";
import { ClaudeReviewer, type ReviewerClient } from "../../gates/src/reviewer.ts";
import type { Demo } from "../../gates/src/demo.ts";
import type { DemoReport, PlaytestReport, Playtester } from "../../gates/src/types.ts";
import { ClaudeJudge, ClaudeLead, ClaudeWorker, type QueryFn } from "../../harness/src/claude.ts";
import type { CheckResult, CheckRunner, WorkerInput } from "../../harness/src/types.ts";
import type { EngineAdapter } from "../../engines/types.ts";
import { PartyAgents } from "../src/agents.ts";
import { Store } from "../src/db.ts";
import { LiveWorlds } from "../src/live.ts";
import { queuedRunner } from "../src/queue.ts";
import { runRealTask } from "../src/realtask.ts";
import { PAUSED_CODE, PAUSED_TEXT, realHarnessRunner, type RealTask } from "../src/workers.ts";
import { testConfig } from "./helpers.ts";

const root = mkdtempSync(join(tmpdir(), "bp-workers-real-"));
after(() => rmSync(root, { recursive: true, force: true }));
const PNG_1PX = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==";

function png(dir: string, name: string): string {
  mkdirSync(dir, { recursive: true });
  const p = join(dir, name);
  writeFileSync(p, Buffer.from(PNG_1PX, "base64"));
  return p;
}

const DEMO: Demo = {
  version: 1,
  duration_ms: 2000,
  inputs: [
    { t_ms: 400, action: "jump", pressed: true },
    { t_ms: 500, action: "jump", pressed: false },
  ],
  shots: [{ t_ms: 800, label: "top of the jump" }],
  expect: [{ label: "the jump rises more than 150 px", subject: "player", property: "global_position:y", from_ms: 400, to_ms: 1500, reduce: "min", relative: true, op: "lt", value: -150 }],
};

/** Godot's place: the build check and the playtester (they'd run through the engine adapter in the sandbox). */
function godotDoubles(seen: { builds: string[]; demos: { dir: string; inputs: number; ok: boolean }[] }) {
  const build: CheckRunner = {
    async run(copyDir: string, outDir: string): Promise<CheckResult> {
      seen.builds.push(copyDir);
      return { ok: true, steps: [{ name: "import", ok: true }], screenshot: png(outDir, "build.png"), logPath: join(outDir, "build.log"), logTail: "", durationMs: 1 };
    },
  };
  const report = (out: string): PlaytestReport => ({
    ok: true, reason: "Played 10 s: no crash, no errors.", seconds: 10, frames: 300, errors: [], screenshots: [png(out, "play-1.png")], probes: [],
    checks: [{ name: "no-crash", ok: true, detail: "no crash" }], logPath: join(out, "playtest.log"), logTail: "",
  });
  const playtest: Playtester = {
    async run(_copy, out) {
      return report(out);
    },
    async demo(dir, out, demo): Promise<DemoReport> {
      // The jump only goes higher when the change is there AND the demo presses jump.
      const ok = readFileSync(join(dir, "scripts/player.gd"), "utf8").includes("-700") && demo.inputs.length > 0;
      seen.demos.push({ dir, inputs: demo.inputs.length, ok });
      const shot = png(out, "demo-1.png");
      const results = demo.expect.map((e, index) => ({ index, label: e.label, ok, detail: ok ? "change -210 lt -150" : "change -120 lt -150" }));
      return {
        ...report(out), ok, reason: ok ? "The demo's checks passed." : "A demo check failed.",
        demo: { ok, file: ".buildparty/demos/P-02.json", passed: ok ? 1 : 0, failed: ok ? 0 : 1, results, durationMs: demo.duration_ms, frames: 60, screenshots: [shot], inputs: "press jump" },
      };
    },
  };
  return { build, playtest };
}

/**
 * T-54b's worker tools (check, run_demo) on a test engine of their own, so the
 * gates' replays counted in `seen.demos` stay exactly the gates'.
 */
function toolEngineDouble(): EngineAdapter {
  return {
    id: "godot", label: "Godot (test double)", exportTargets: ["web"],
    supports: { newGame: false, check: true, test: false, build: true, runHeadless: true, screenshot: true, export: false, kits: false, liveReload: false },
    available: () => true,
    isGameDir: (d: string) => existsSync(join(d, "project.godot")),
    notGameReason: (d: string) => `${d} is not a game`,
    async check(_dir: string, out: string): Promise<CheckResult> {
      mkdirSync(out, { recursive: true });
      return { ok: true, steps: [{ name: "import", ok: true }], logPath: join(out, "check.log"), logTail: "", durationMs: 1 };
    },
    async runDemo(dir: string, out: string, demo: Demo): Promise<DemoReport> {
      const ok = readFileSync(join(dir, "scripts/player.gd"), "utf8").includes("-700");
      const shot = png(out, "tool-demo-1.png");
      const results = demo.expect.map((e, index) => ({ index, label: e.label, ok, detail: ok ? "change -210 lt -150" : "change -120 lt -150" }));
      return {
        ok, reason: ok ? "passed" : "failed", seconds: 2, frames: 60, errors: [], screenshots: [shot], probes: [], checks: [], logPath: join(out, "demo.log"), logTail: "",
        demo: { ok, file: ".buildparty/demos/P-02.json", passed: ok ? 1 : 0, failed: ok ? 0 : 1, results, durationMs: demo.duration_ms, frames: 60, screenshots: [shot], inputs: "press jump" },
      };
    },
  } as unknown as EngineAdapter;
}

/** A real ClaudeWorker that, like a T-54b worker, runs its own check and demo before it finishes. */
class ToolUsingWorker extends ClaudeWorker {
  override async run(input: WorkerInput) {
    const out = await super.run(input);
    assert.ok(input.selfCheck, "the real worker gets the self-check tools");
    assert.equal((await input.selfCheck.check()).ok, true);
    assert.equal((await input.selfCheck.runDemo()).ok, true);
    return out;
  }
}

/** The Agent SDK's query(), mocked: the lead returns a plan; the worker edits its copy like Claude Code would. */
function mockQuery(seen: { lead: number; worker: string[] }): QueryFn {
  return ((req: { prompt: string; options: { cwd: string; outputFormat?: unknown } }) => {
    const { options } = req;
    return (async function* () {
      if (options.outputFormat) {
        seen.lead++;
        yield { type: "result", subtype: "success", result: "", structured_output: { summary: "Raise the jump.", steps: ["Change JUMP", "Write the demo"], acceptance: [] }, total_cost_usd: 0.05, num_turns: 2 };
        return;
      }
      seen.worker.push(options.cwd);
      assert.match(req.prompt, /Write the input demo \.buildparty\/demos\/P-02\.json FIRST/, "the worker is told to write the demo first");
      // Demo first, then the code (what the prompt asks).
      mkdirSync(join(options.cwd, ".buildparty/demos"), { recursive: true });
      writeFileSync(join(options.cwd, ".buildparty/demos/P-02.json"), JSON.stringify(DEMO));
      const f = join(options.cwd, "scripts/player.gd");
      writeFileSync(f, readFileSync(f, "utf8").replace("-560.0", "-700.0"));
      yield {
        type: "result", subtype: "success", total_cost_usd: 0.3, num_turns: 9,
        result: "Jumps now go about 25% higher. Changed `JUMP` in scripts/player.gd from -560 to -700. The player can now reach the high ledge.",
      };
    })();
  }) as unknown as QueryFn;
}

/** The reviewer's Messages client, mocked: passes every check it was asked about, by name. */
function mockReviewer(seen: { reviews: string[][] }): ReviewerClient {
  return {
    parse: (async (req: { messages: { content: { type: string; text?: string }[] }[] }) => {
      const text = req.messages[0].content.filter((c) => c.type === "text").map((c) => c.text).join("\n");
      const criteria = [...text.matchAll(/^\d+\. ((?:demo|shot|probe|visible|test): .+)$/gm)].map((m) => m[1]);
      seen.reviews.push(criteria);
      return {
        stop_reason: "end_turn", usage: { input_tokens: 1000, output_tokens: 200 },
        parsed_output: { pass: true, score: 8, reasons: ["The jump is clearly higher in the demo frames."], criteria: criteria.map((c) => ({ criterion: c, pass: true, reason: "seen in the demo" })) },
      };
    }) as unknown as ReviewerClient["parse"],
  };
}

function setupGame(name: string) {
  const gamesDir = join(root, name, "games");
  const gameDir = join(gamesDir, "jumpy");
  mkdirSync(join(gameDir, "scripts"), { recursive: true });
  writeFileSync(join(gameDir, "project.godot"), "config_version=5\n[application]\nconfig/name=\"Jumpy\"\n");
  writeFileSync(join(gameDir, "scripts/player.gd"), "extends Node\nconst SPEED := 200.0\nconst JUMP := -560.0\n");
  return { gamesDir, gameDir };
}

function plan(): PartyPlan {
  return {
    version: 1, game: "games/jumpy", gameSoul: ".buildparty/GameSoul.md", styleBible: ".buildparty/style-bible.md",
    kit: { slug: "mp-platformer", policy: "multiplayer", setup: "true" }, revision: 1,
    lanes: [
      { id: "player", name: "Player and controls", focus: "The hero", ownerId: "m1" },
      { id: "world", name: "World", focus: "The level", ownerId: "director" },
      { id: "art", name: "Art", focus: "The look", ownerId: "director" },
    ],
    tasks: [{ id: "P-02", laneId: "player", title: "Higher jump", task: "Make the player jump higher so the high ledge is reachable.", acceptance: ["The player jumps higher than before"], dependsOn: [], mechanic: true, evidence: ["demo"] }],
  };
}

function approved(p: PartyPlan): TestLink {
  const link = new TestLink(FRIENDS);
  link.must("proposeTasks", {
    lanes: p.lanes.map((l) => ({ id: l.id, name: l.name })),
    tasks: p.tasks.map((t) => ({ id: boardTaskId(p.revision, t.id), laneId: t.laneId, title: t.title, acceptance: t.acceptance, agent: "worker" })),
  });
  link.must("approvePlan", { actorId: "m1" });
  return link;
}

test("real mode: an approved lane task runs lead, worker in a sandbox copy, gates with the mutant check, merge queue and live patch", { timeout: 60_000 }, async () => {
  const { gamesDir, gameDir } = setupGame("e2e");
  const seen = { lead: 0, worker: [] as string[], builds: [] as string[], demos: [] as { dir: string; inputs: number; ok: boolean }[], reviews: [] as string[][], execs: [] as RealTask[] };
  const q = mockQuery(seen);
  const godot = godotDoubles(seen);
  const workRoot = join(root, "e2e", "workers");
  const real = realHarnessRunner({
    partyId: "p_e2e", workRoot, attemptsRoot: join(root, "e2e", "attempts"),
    exec: (t) => {
      seen.execs.push(t);
      return runRealTask(t, {
        isolation: () => ({ ok: true, mode: "userns" }),
        harness: () => ({
          lead: new ClaudeLead(15, 1, q),
          worker: new ToolUsingWorker(q),
          judge: new ClaudeJudge({ parse: async () => assert.fail("the gates' reviewer judges, not the T-05 judge") } as never),
          checks: godot.build,
          engine: toolEngineDouble(),
          gates: new GatePipeline({ build: godot.build, playtest: godot.playtest, reviewer: new ClaudeReviewer(mockReviewer(seen)) }, { mutantCheck: true }),
        }),
      });
    },
  });
  const live = new LiveWorlds({ godot: "godot-not-needed", gamesDir, workDir: join(root, "e2e", "live"), patchDir: join(root, "e2e", "patches"), log: () => undefined });
  const status: string[] = [];
  const merged: string[][] = [];
  const runner = queuedRunner({
    partyId: "p_e2e", live, inner: real, workDir: join(root, "e2e", "queue"),
    kind: () => "feature", owner: () => "m1", who: () => "Ana", claims: () => [], status: (a, t) => status.push(`${a}: ${t}`), claim: () => undefined,
    onMerged: (ids) => merged.push(ids),
  });
  const p = plan();
  const link = approved(p);
  const adapter = new HarnessAdapter(link, { gameDir, outDir: join(root, "e2e", "runs"), runner, record: (_id, r) => r.record });
  adapter.queue(p);
  await adapter.runAll();
  const r = adapter.results.get("P-02")! as HarnessOutcome & { live?: { ok: boolean } };
  assert.equal(r.status, "passed", r.failureReport ?? r.error);
  assert.equal(r.workers, "real");

  // Lead plan, then the worker in its own copy under the work root (never the live folder).
  assert.equal(seen.lead, 1);
  assert.equal(seen.worker.length, 1);
  assert.ok(resolve(seen.worker[0]).startsWith(resolve(workRoot)), `worker copy ${seen.worker[0]} is under ${workRoot}`);
  // Gates: build, the demo, the mutant base replay (fails: no change there), the hands-off replay (fails: no input), reviewer.
  assert.deepEqual(seen.demos.map((d) => [d.ok, d.inputs]), [[true, 2], [false, 2], [false, 0]]);
  assert.deepEqual(seen.reviews, [["demo: The player jumps higher than before"]], "the reviewer judged the check by its evidence type");
  // The call carried the plan's mechanic flag and the party's own failure-memory folder.
  assert.equal(seen.execs[0].call.mechanic, true);
  assert.equal(seen.execs[0].attemptsDir, join(root, "e2e", "attempts", "p_e2e"));
  // Merge queue and live patch: the change is in the game folder and the version went live.
  assert.match(readFileSync(join(gameDir, "scripts/player.gd"), "utf8"), /JUMP := -700\.0/);
  assert.deepEqual(merged, [["P-02"]]);
  assert.equal(r.live?.ok, true);
  assert.ok(status.some((l) => /Live in version m\d/.test(l)), status.join("\n"));
  // Item 6: the Board's record: plain changes, the demo's frames and counts, real mode.
  const task = link.state.tasks.find((t) => t.id === "P-02")!;
  assert.equal(task.status, "done");
  assert.deepEqual(task.gate, { build: "pass", playtest: "pass", reviewer: "pass" });
  assert.equal(task.evidence?.mode, "real");
  assert.deepEqual(task.evidence?.demo, { passed: 1, failed: 0 });
  assert.equal(task.evidence?.files, 2);
  assert.ok(task.evidence!.frames.length >= 1 && task.evidence!.frames.every((f) => f.endsWith(".png")));
  assert.ok(task.changes?.some((c) => /reach the high ledge/.test(c)), JSON.stringify(task.changes));
  assert.ok(task.changes!.every((c) => !/scripts\/player\.gd|`/.test(c)), "no paths or code on the Board");
});

/** Every relative import of a module, recursively (TS sources only). */
function importGraph(entry: string, seen = new Set<string>()): Set<string> {
  if (seen.has(entry) || !existsSync(entry)) return seen;
  seen.add(entry);
  const src = readFileSync(entry, "utf8");
  for (const m of src.matchAll(/^\s*(?:import|export)\s[^;]*?from\s+"(\.[^"]+)"|^\s*import\s+"(\.[^"]+)"|await import\("(\.[^"]+)"\)/gm)) {
    const rel = m[1] ?? m[2] ?? m[3];
    if (rel.endsWith(".ts")) importGraph(resolve(dirname(entry), rel), seen);
  }
  return seen;
}

test("no stand-in module on the real path: the worker child imports no fake, no dry CLI, no dry builder", () => {
  const src = join(import.meta.dirname, "../src");
  const graph = [...importGraph(join(src, "worker-main.ts"))].map((f) => f.split("/server/")[1] ?? f);
  assert.ok(graph.includes("harness/src/harness.ts") && graph.includes("gates/src/pipeline.ts") && graph.includes("harness/src/claude.ts"), graph.join("\n"));
  const standIns = graph.filter((f) => /(^|\/)fake\.ts$|harness\/src\/cli\.ts$|app\/src\/agents\.ts$|flow\/src\/fake/.test(f));
  assert.deepEqual(standIns, [], `stand-ins reachable from the real worker: ${standIns.join(", ")}`);
});

async function agentsFor(name: string, over: Partial<ConstructorParameters<typeof PartyAgents>[1]>) {
  const config = await testConfig({ gamesDir: join(root, name, "games"), playDir: join(root, name, "play"), models: "fake" });
  const store = new Store(":memory:");
  const lines: string[] = [];
  const a = new PartyAgents(`p_${name}`, { config, store, log: (l) => lines.push(l), ...over });
  return { a, lines, config };
}

test("PartyAgents in real mode runs every task through the real runner (the dry CLI is never called)", async () => {
  const execs: RealTask[] = [];
  const { a, lines } = await agentsFor("pick", {
    workers: { mode: "real", paused: false, reason: "test: real" },
    realWorkers: { workRoot: join(root, "pick", "work"), attemptsRoot: join(root, "pick", "attempts"), exec: async (t) => (execs.push(t), { status: "passed", cost: { usd: 0.42 } }) },
  });
  assert.equal(a.workers.mode, "real");
  const run = (a as unknown as { harness: (c: HarnessCall) => Promise<HarnessOutcome> }).harness;
  const r = await run({ gameDir: join(root, "pick", "games", "g"), task: "Higher jump", acceptance: ["demo: higher"], out: join(root, "pick", "out"), taskId: "P-01", laneId: "player", mechanic: true });
  assert.equal(r.status, "passed");
  assert.equal(r.workers, "real");
  assert.equal(execs.length, 1);
  assert.equal(execs[0].attemptsDir, join(root, "pick", "attempts", "p_pick"));
  assert.ok(lines.some((l) => /workers: real: test: real/.test(l)), lines.join("\n"));
  assert.ok(lines.some((l) => /\[workers\] real P-01/.test(l)));
  await a.close();
});

test("dry mode is labelled dry in the log and on the task's evidence", { timeout: 120_000 }, async () => {
  const { a, lines } = await agentsFor("dry", { workers: { mode: "dry", paused: false, reason: "test: dry" } });
  const { gameDir } = setupGame("dry-game");
  const run = (a as unknown as { harness: (c: HarnessCall) => Promise<HarnessOutcome> }).harness;
  const r = await run({ gameDir, task: "Make the sky purple", acceptance: ["visible: the sky is purple"], out: join(root, "dry", "out"), taskId: "P-01", laneId: "art" });
  assert.equal(r.workers, "dry");
  assert.deepEqual(r.record?.evidence, { mode: "dry", frames: [] });
  assert.ok(lines.some((l) => /\[workers\] dry P-01 \(art\): stand-in workers, \$0/.test(l)), lines.join("\n"));
  await a.close();
});

test("no key in production: the task waits with 'AI building is paused' for the host, nothing crashes", async () => {
  const { a, lines } = await agentsFor("paused", { workers: { mode: "real", paused: true, reason: "NODE_ENV=production but ANTHROPIC_API_KEY is not set" } });
  const p = plan();
  const link = approved(p);
  const notices: { m: string | null; level: string; text: string; code?: string }[] = [];
  // The party's link, as the room gives it (the notice goes to the host).
  (a as unknown as { link: unknown }).link = { board: () => link.board(), notice: (m: string | null, level: string, text: string, code?: string) => notices.push({ m, level, text, code }) };
  const run = (a as unknown as { harness: (c: HarnessCall) => Promise<HarnessOutcome> }).harness;
  const adapter = new HarnessAdapter(link, {
    gameDir: "/nowhere", outDir: join(root, "paused", "runs"), runner: run,
    onPaused: () => (a as unknown as { sayPaused(): void }).sayPaused(),
  });
  adapter.queue(p);
  await adapter.runAll();
  await adapter.runAll();
  const task = link.state.tasks.find((t) => t.id === "P-02")!;
  assert.equal(task.status, "todo", "the task waits; it did not fail");
  assert.deepEqual(adapter.parked, ["P-02"]);
  assert.equal(adapter.results.size, 0);
  assert.match(link.state.status.find((l) => l.agent === "lane:player")!.text, /waits, AI building is paused/);
  assert.equal(notices.length, 1, "the host hears it once");
  assert.deepEqual(notices[0], { m: link.board().party.hostId, level: "warn", text: PAUSED_TEXT, code: PAUSED_CODE });
  assert.ok(!/budget|cost|\$/i.test(PAUSED_TEXT), "T-48: no money words for hosts");
  assert.ok(lines.some((l) => /AI building is paused/.test(l)));
  await a.close();
});

test("an exhausted allowance parks a real task (it waits for building to resume), it never fails", async () => {
  const partyId = "p_full";
  const link = approved(plan());
  budgets.attach(partyId, { board: () => ({ ...link.board(), party: { ...link.board().party, budgetUsd: 1 } }) as never });
  budgets.party(partyId).record({ usd: 1, agent: "studio" });
  let ran = 0;
  const real = realHarnessRunner({ partyId, workRoot: join(root, "full", "work"), attemptsRoot: join(root, "full", "attempts"), exec: async () => (ran++, { status: "passed" }) });
  let waited = 0;
  const guarded = admitted(real, partyId, () => waited++);
  const pending = guarded({ gameDir: "/g", task: "Higher jump", acceptance: ["demo: higher"], out: join(root, "full", "out"), taskId: "P-02", laneId: "player" });
  const state = await Promise.race([pending.then(() => "ran"), new Promise((r) => setTimeout(() => r("waiting"), 300))]);
  assert.equal(state, "waiting");
  assert.equal(waited, 1, "the lane is told it waits");
  assert.equal(ran, 0, "no model spend past the allowance");
  assert.equal(budgets.party(partyId).waiting, 1, "the task is parked in the usage line, not dropped");
  // The host raises it: the parked task runs.
  budgets.party(partyId).raise(5);
  assert.equal((await pending).status, "passed");
  assert.equal(ran, 1);
});
