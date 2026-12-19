// T-95: check each task's plan-time contract (contract.json, the format in
// server/gates/src/contract.ts) the way a lead would before handing it out:
// it must parse and must FAIL on the unchanged game (a contract the base
// already meets checks nothing the change must do). As a fairness check for
// the eval suite (like the verifiers' "passes on the reference"), it must
// also pass on the task's correct attempt (attempts/reference).
//
//   worker-eval contract-check [--tasks a,b] [--jobs n]
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { loadAttempts, prepareAttempt } from "./attempts.ts";
import { ensureFetched, prepareBase } from "./bases.ts";
import { BUILD_DIR } from "./paths.ts";
import { loadBases, loadTasks, type Task } from "./tasks.ts";

export interface ScenarioRun {
  ok: boolean;
  failed: string[];
  error?: string;
}

/** Runs one scenario on a prepared game (build first, as the gates do). */
export type RunScenario = (gameDir: string, outDir: string, scenario: unknown, allow?: string[]) => Promise<ScenarioRun>;

export interface ContractCheck {
  task: string;
  problems: string[];
  base: ScenarioRun[];
  reference: ScenarioRun[];
}

/** Pure: what is wrong with a contract given its runs on the base game and on the correct attempt. */
export function contractProblems(base: ScenarioRun[], reference: ScenarioRun[], newActions: string[][] = []): string[] {
  const p: string[] = [];
  // A scenario that presses an input action the unchanged game lacks (the new mechanic's key) cannot run there: that is its failure on the base, not a broken contract.
  const crashed = (r: ScenarioRun, i: number) => r.error !== undefined && !(newActions[i]?.length);
  base.forEach((r, i) => crashed(r, i) && p.push(`scenario ${i + 1} did not run on the unchanged game: ${r.error}`));
  if (base.length && base.every((r, i) => !crashed(r, i)) && base.every((r) => r.ok)) p.push("passes on the unchanged game: it checks nothing the change must do");
  reference.forEach((r, i) => !r.ok && p.push(`scenario ${i + 1} fails on the correct attempt: ${r.error ?? r.failed.join("; ")}`));
  return p;
}

/** Input action names in a project.godot's [input] section. */
export function inputActions(projectGodot: string): Set<string> {
  const sec = /^\[input\]\s*$([\s\S]*?)(?=^\[|(?![\s\S]))/m.exec(projectGodot)?.[1] ?? "";
  return new Set([...sec.matchAll(/^([A-Za-z0-9_./ -]+?)\s*=/gm)].map((m) => m[1].trim()));
}

async function realRunner(): Promise<RunScenario> {
  const { evalGates } = await import("./engine.ts");
  const { StoredReviewer } = await import("./replay.ts");
  const { scenarioOutcome } = await import("../../../server/gates/src/contract.ts");
  return async (gameDir, outDir, scenario, allow = []) => {
    const { engine, checks } = evalGates(gameDir, { allowUnisolated: process.env.BP_ALLOW_UNISOLATED === "1" }, new StoredReviewer(true));
    const build = await checks.run(gameDir, join(outDir, "build"));
    if (!build.ok) return { ok: false, failed: [], error: `build failed (${build.steps.filter((s) => !s.ok).map((s) => s.name).join(", ")})` };
    const pt = engine.playtester!(checks);
    const r = await pt.demo!(gameDir, outDir, scenario as never, join(outDir, "contract.json"));
    // The gate's own rule (allow_errors forgives the unchanged game's own error lines).
    const o = scenarioOutcome(r, allow);
    return { ok: o.ok, failed: o.failed.map((x) => `${x.label}: ${x.detail}`), ...(o.broken ? { error: o.broken.replace(/\s+/g, " ").slice(0, 300) } : {}) };
  };
}

export async function checkTask(task: Task, run: RunScenario, scratch: string): Promise<ContractCheck> {
  const bases = loadBases();
  const contract = JSON.parse(readFileSync(task.contract!, "utf8"));
  const { parseContract } = await import("../../../server/gates/src/contract.ts");
  const parsed = parseContract(contract);
  if (!parsed.ok) return { task: task.id, problems: [`invalid: ${parsed.error}`], base: [], reference: [] };
  const dir = join(scratch, task.id);
  rmSync(dir, { recursive: true, force: true });
  const baseGame = prepareBase(task, bases, join(dir, "base", task.base));
  const ref = loadAttempts(task).find((a) => a.slug === "reference");
  const refGame = ref ? prepareAttempt(task, bases, ref, join(dir, "reference", task.base)) : undefined;
  const base: ScenarioRun[] = [];
  const reference: ScenarioRun[] = [];
  for (const [i, s] of parsed.contract.scenarios.entries()) {
    const allow = parsed.contract.allow_errors ?? [];
    base.push(await run(baseGame, join(dir, "out", "base", `scenario-${i + 1}`), s, allow));
    if (refGame) reference.push(await run(refGame, join(dir, "out", "reference", `scenario-${i + 1}`), s, allow));
  }
  const actions = inputActions(readFileSync(join(baseGame, "project.godot"), "utf8"));
  const newActions = parsed.contract.scenarios.map((s) => [...new Set(s.inputs.flatMap((x) => (x.action ? [x.action] : [])))].filter((a) => !a.startsWith("ui_") && !actions.has(a)));
  const problems = contractProblems(base, reference, newActions);
  if (!refGame) problems.push("no attempts/reference to check it against");
  return { task: task.id, problems, base, reference };
}

export async function contractCheckRun(o: { tasks?: string[]; jobs?: number; run?: RunScenario; log?: (l: string) => void }): Promise<number> {
  const log = o.log ?? ((l: string) => console.log(l));
  const tasks = loadTasks(o.tasks).filter((t) => t.contract);
  const bases = loadBases();
  for (const t of tasks) ensureFetched(bases[t.base]);
  const run = o.run ?? (await realRunner());
  const scratch = join(BUILD_DIR, "contract-check");
  mkdirSync(scratch, { recursive: true });
  const results: ContractCheck[] = [];
  let next = 0;
  await Promise.all(Array.from({ length: Math.max(1, Math.min(o.jobs ?? 1, tasks.length)) }, async () => {
    while (next < tasks.length) {
      const t = tasks[next++];
      const c = await checkTask(t, run, scratch);
      results.push(c);
      const fmt = (rs: ScenarioRun[]) => rs.map((r) => (r.error ? `error (${r.error})` : r.ok ? "pass" : `fail [${r.failed.join(" | ")}]`)).join(", ");
      log(`[contract] ${t.id}: ${c.problems.length ? `PROBLEM ${c.problems.join("; ")}` : "ok"}\n  base: ${fmt(c.base)}\n  reference: ${fmt(c.reference)}`);
    }
  }));
  const bad = results.filter((r) => r.problems.length);
  log(`[contract] ${results.length} contracts, ${bad.length} with problems${bad.length ? `: ${bad.map((b) => b.task).join(", ")}` : ""}.`);
  return bad.length ? 1 : 0;
}
