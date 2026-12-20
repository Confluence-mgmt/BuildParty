/**
 * T-47: one real harness task, as the worker child (src/worker-main.ts) runs
 * it: the T-05 harness (Opus lead, Sonnet worker, Claude Agent SDK) with the
 * T-07 gates, all through the game's T-34 engine adapter, so every Godot run
 * goes through T-26c's `sandbox.runGodot` (the adapter's checks and
 * playtester are its only Godot launchers). Nothing here is a stand-in: the
 * dry path (src/agents.ts DryPlayBuilder plus `harness run --fake`) is never
 * imported (tests/workers-real.test.ts walks the imports).
 *
 * The gates run the code-first reviewer (T-54c; default, BP_REVIEWER=classic opts out)
 * and always the mutant check (this task, item 9). The task text tells the
 * worker to write its input demo first (item 8), and every check carries its
 * evidence type (src/planlint.ts in the producer).
 */
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { HarnessCall, HarnessOutcome, TaskRecord } from "../../agents/producer/src/adapter.ts";
import { harnessAcceptance } from "../../agents/producer/src/planlint.ts";
import { engineFor } from "../../engines/registry.ts";
import { codeFirstJudge } from "../../gates/src/evidence.ts";
import { nonVisualGates } from "../../gates/src/nonvisual.ts";
import { GatePipeline } from "../../gates/src/pipeline.ts";
import { ClaudeReviewer } from "../../gates/src/reviewer.ts";
import { loadAgent, SKILLS_DIR, type AgentProfile, type Role } from "../../harness/src/agents.ts";
import { ClaudeJudge, ClaudeLead, ClaudeWorker } from "../../harness/src/claude.ts";
import { engineContracts } from "../../harness/src/contractwriter.ts";
import { runHarness, type HarnessDeps, type HarnessOptions } from "../../harness/src/harness.ts";
import { workerIsolation, type WorkerIsolation } from "../../harness/src/sandbox.ts";
import type { HarnessResult } from "../../harness/src/types.ts";
import { SUPERVISOR_ROOTS, underRoots, type RealTask } from "./workers.ts";

/** Per-task defaults for party work [guess from batches 6 and 7: accepted tasks cost $0.40 to $1.20]. */
export const PARTY_TASK_USD = 2;
export const PARTY_WORKER_USD = 1;

export interface RealTaskDeps {
  /** The harness roles and gates for a game (default: the real Claude roles and the engine's gates). */
  harness?: (gameDir: string) => HarnessDeps;
  /** Default: T-26e's workerIsolation(). */
  isolation?: () => WorkerIsolation;
  /** Folders worker copies may live under (default /tmp and /data, the supervisor's roots). */
  roots?: string[];
}

/**
 * T-95: plan contracts on the party path, ON by default (BP_CONTRACTS=0
 * turns them off). The lead model writes the checks the gates replay (from
 * the player's words and the unchanged game) before the worker starts; the
 * worker never sees them. On since the blind held-out score met the bar
 * (decision 0095: precision 96% >= 95%, recall 92% >= 90% on 52 wrong
 * changes the prompt never saw).
 */
export function contractsOn(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.BP_CONTRACTS?.trim() !== "0";
}

/**
 * T-96: the starter plan's "Core loop" task (Producer withCoreLoop keeps its title) builds the
 * level. Blind contracts for it fixed positions the worker had yet to choose and refused every
 * attempt (clean runs 5, 7, 9), and the T-95 set had no such task: it keeps today's gates.
 */
export function levelTask(task: string): boolean {
  return /^Core loop:/i.test(task.trim());
}

/** The real roles and gates (T-34: the engine adapter supplies checks and playtester). */
export function realHarnessDeps(gameDir: string, env: NodeJS.ProcessEnv = process.env): HarnessDeps {
  const engine = engineFor(gameDir);
  // Quick import mode, as the studio's task gates (server/e2e liveDeps): the web export runs once per build, not per attempt.
  const checks = engine.checks({ quick: true });
  checks.prepare?.(gameDir);
  if (!engine.playtester) {
    // T-38: no headless play (Roblox): T-37's non-visual gates (build, playtest
    // skipped, Opus reviewer on code evidence) and the engine's own worker role.
    // No plan contracts: they replay scenarios, which this engine can't.
    const gates = nonVisualGates(checks, { engineLabel: engine.label });
    const worker = new ClaudeWorker(undefined, { env, profile: engineWorkerProfile(engine.id) });
    return { lead: new ClaudeLead(), worker, judge: new ClaudeJudge(), checks, gates, engine };
  }
  const gates = new GatePipeline(
    { build: checks, playtest: engine.playtester(checks), reviewer: new ClaudeReviewer(), judge: codeFirstJudge(env) },
    // T-54b fix: the worker's own demo is evidence for the reviewer, never a gate by itself.
    { mutantCheck: true, demoEvidence: true },
  );
  const deps: HarnessDeps = { lead: new ClaudeLead(), worker: new ClaudeWorker(), judge: new ClaudeJudge(), checks, gates, engine };
  if (contractsOn(env)) deps.contracts = engineContracts(engine, checks);
  return deps;
}

/** T-38: repo-level worker roles per engine (agents/<role>/AGENT.md, T-37). */
export const ENGINE_WORKER_ROLES: Record<string, string> = { roblox: "roblox-programmer" };
const REPO_AGENTS = resolve(fileURLToPath(new URL("../../../agents", import.meta.url)));

/** The worker profile for an engine without a playtester; throws for an engine with no role. */
export function engineWorkerProfile(engineId: string): AgentProfile {
  const role = ENGINE_WORKER_ROLES[engineId];
  if (!role) throw new Error(`no worker role for the ${engineId} engine`);
  return loadAgent(role as Role, { agents: REPO_AGENTS, skills: SKILLS_DIR });
}

/** The worker's task text: the demo comes first for mechanic tasks (item 8), and why (the mutant check). */
export function realTaskText(call: Pick<HarnessCall, "task" | "taskId" | "mechanic">): string {
  if (call.mechanic === false) return call.task;
  const demo = `.buildparty/demos/${call.taskId}.json`;
  const first =
    `Write the input demo ${demo} FIRST, before any code: timed inputs plus expectations that FAIL on the game as it is now ` +
    "and pass once your change works. The gates replay it on the unchanged game and with no input; a demo that passes " +
    "either way is rejected.";
  return call.mechanic ? `${call.task}\n\n${first}` : `${call.task}\n\nIf this task adds or changes a mechanic: ${first}`;
}

/** Runs one task for real. Never throws: errors come back as an "error" outcome. */
export async function runRealTask(t: RealTask, deps: RealTaskDeps = {}): Promise<HarnessOutcome & { refused?: boolean }> {
  const iso = (deps.isolation ?? (() => workerIsolation()))();
  if (!iso.ok) {
    const error = `real workers refused: worker tool processes cannot be isolated here (${iso.why})`;
    return { status: "error", error, failureReport: error, refused: true };
  }
  const roots = deps.roots ?? SUPERVISOR_ROOTS;
  if (!underRoots(t.workRoot, roots)) {
    const error = `worker copies must be under ${roots.join(" or ")} (the sandbox supervisor's roots), not ${t.workRoot}`;
    return { status: "error", error, failureReport: error, refused: true };
  }
  const c = t.call;
  // The gates sandbox reads the artifacts folder too, so it must be under the roots as well.
  const out = underRoots(c.out, roots) ? c.out : join(t.workRoot, "out", c.taskId);
  mkdirSync(out, { recursive: true });
  try {
    const hd = (deps.harness ?? realHarnessDeps)(c.gameDir);
    // T-54b (PR 93) reads attemptsDir: one failure memory per party, outside every sandboxed folder.
    const opts: HarnessOptions & { attemptsDir?: string } = {
      gameDir: c.gameDir,
      task: realTaskText(c),
      // T-95: the contract writer reads the player's words, not the worker's demo-first instructions.
      contractTask: c.task,
      // T-96: the starter plan's Core loop task builds the level; a blind contract can't know its layout (clean runs 5, 7, 9).
      ...(levelTask(c.task) ? { noContract: true } : {}),
      taskId: c.taskId,
      ...(typeof c.mechanic === "boolean" ? { mechanic: c.mechanic } : {}),
      acceptance: harnessAcceptance(c.acceptance),
      maxAttempts: t.caps?.attempts,
      caps: { taskUsd: t.caps?.taskUsd ?? PARTY_TASK_USD, workerUsd: t.caps?.workerUsd ?? PARTY_WORKER_USD },
      artifactsDir: out,
      workRoot: join(t.workRoot, "copies", `${c.taskId}-${Date.now().toString(36)}`),
      attemptsDir: t.attemptsDir,
    };
    const r = await runHarness(opts, hd);
    return { ...r, workers: "real", record: taskRecord(r) };
  } catch (e) {
    const error = (e as Error).message;
    return { status: "error", error, failureReport: error };
  }
}

/** Most frames a task's record shows. */
export const MAX_FRAMES = 6;

/**
 * T-47 item 6: the Board record of a run: the worker's summary in plain
 * sentences (never code or paths), the demo's counts and frames from the
 * attempt that counted, the number of files it changed.
 */
export function taskRecord(r: HarnessResult): TaskRecord {
  const last = r.attempts.at(-1);
  const changes = plainChanges(last?.worker.summary ?? "");
  const gatesDir = last ? join(r.artifacts.dir, `attempt-${last.attempt}`, "gates") : undefined;
  const frames = gatesDir ? pngs(join(gatesDir, "demo")).slice(0, MAX_FRAMES) : [];
  if (!frames.length && r.artifacts.screenshot) frames.push(r.artifacts.screenshot);
  const demo = demoCounts(gatesDir);
  return {
    ...(changes.length ? { changes } : {}),
    evidence: {
      mode: "real",
      frames,
      ...(demo ? { demo } : {}),
      ...(last ? { files: last.changedFiles.length } : {}),
    },
  };
}

/** Up to 8 short sentences from the worker's own summary, with code, paths and markdown taken out. */
export function plainChanges(summary: string): string[] {
  const text = summary
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`[^`]*`/g, "")
    .replace(/\b[\w./-]+\.(gd|tscn|tres|json|cfg|godot|md|png|ts|js)\b/g, "")
    .replace(/[#*_>]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const out: string[] = [];
  for (const s of text.split(/(?<=[.!?])\s+|\s+-\s+|\n/)) {
    const line = s.replace(/^[\s,;:-]+|[\s,;:]+$/g, "").trim();
    if (line.length < 8 || /^(i |i'|summary|done|all checks|the task|attempt)/i.test(line)) continue;
    out.push(line.length > 140 ? `${line.slice(0, 137).trimEnd()}...` : line);
    if (out.length === 8) break;
  }
  return out;
}

function pngs(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => f.endsWith(".png")).sort().map((f) => join(dir, f));
}

function demoCounts(gatesDir: string | undefined): { passed: number; failed: number } | undefined {
  if (!gatesDir || !existsSync(join(gatesDir, "gates.json"))) return undefined;
  try {
    const g = JSON.parse(readFileSync(join(gatesDir, "gates.json"), "utf8")) as { demo?: { passed: number; failed: number } };
    return g.demo ? { passed: g.demo.passed, failed: g.demo.failed } : undefined;
  } catch {
    return undefined;
  }
}


export { copyFrames } from "./workers.ts";
