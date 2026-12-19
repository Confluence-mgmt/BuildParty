// T-95 blind test: the lead model writes each task's contract from the
// request and acceptance lines alone (server/harness/src/contractwriter.ts),
// reading and measuring only the unchanged game: no reference, no attempts,
// no flaw notes, no hand-written contract. Then the wrong-change set is
// replayed with those contracts (wrong-set --contracts-dir) at $0.
//
//   worker-eval contract-write --out <dir> [--tasks a,b] [--max-usd 5] [--jobs n]
//
// Writes <dir>/<task id>/contract.json (when valid) and result.json, logs one
// BLINDCONTRACT line per task (job logs are readable where artifacts are not)
// and a spend row. A dollar cap is kept like set-judge's: a task starts only
// while spent + in flight + this one (each at the dearest seen) fit the cap.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ensureFetched, prepareBase } from "./bases.ts";
import { appendSpend } from "./run.ts";
import { acceptanceLines, loadBases, loadTasks, type Task } from "./tasks.ts";
import type { ContractWriterInput, ContractWriterOutput, Measured, MeasureFn } from "../../../server/harness/src/contractwriter.ts";

export type WriteFn = (input: ContractWriterInput) => Promise<ContractWriterOutput>;
/** Builds the unchanged game once and returns its measure function (or why it could not). */
export type MeasureFor = (gameDir: string, scratch: string) => Promise<MeasureFn>;

export interface BlindRow {
  task: string;
  base: string;
  costUsd: number;
  measures: number;
  ok: boolean;
  error?: string;
}

/** Tasks interleaved by base (one of each base in turn), so a cap that stops early still spans every kit. */
export function spreadByBase(tasks: Task[]): Task[] {
  const by = new Map<string, Task[]>();
  for (const t of tasks) by.set(t.base, [...(by.get(t.base) ?? []), t]);
  const out: Task[] = [];
  for (let i = 0; out.length < tasks.length; i++) for (const list of by.values()) if (list[i]) out.push(list[i]);
  return out;
}

export async function writeContracts(o: {
  tasks: Task[];
  out: string;
  capUsd: number;
  jobs?: number;
  estUsd?: number;
  /** The most one task may spend (the writer's own budget): never reserve less than this. */
  maxTaskUsd?: number;
  write: WriteFn;
  measureFor: MeasureFor;
  prepare?: (task: Task, dest: string) => string;
  kitCard?: (gameDir: string) => string | undefined;
  log?: (l: string) => void;
}): Promise<{ rows: BlindRow[]; costUsd: number }> {
  const log = o.log ?? ((l: string) => console.log(l));
  const bases = loadBases();
  const prepare = o.prepare ?? ((t: Task, dest: string) => prepareBase(t, bases, dest));
  const queue = spreadByBase(o.tasks);
  const rows: BlindRow[] = [];
  let spent = 0;
  let reserved = 0;
  let inFlight = 0;
  // The dearest task seen so far, or the default guess until one has finished.
  const floor = o.maxTaskUsd ?? 0;
  let est = Math.max(o.estUsd ?? 0.3, floor);
  let seen = false;
  let next = 0;
  await Promise.all(Array.from({ length: Math.max(1, Math.min(o.jobs ?? 2, queue.length)) }, async () => {
    while (next < queue.length) {
      const task = queue[next++];
      const dir = join(o.out, task.id);
      rmSync(dir, { recursive: true, force: true });
      mkdirSync(dir, { recursive: true });
      const row: BlindRow = { task: task.id, base: task.base, costUsd: 0, measures: 0, ok: false };
      // Calls in flight may still come in under their reservation: wait for them before giving up on a task.
      while (inFlight > 0 && spent + reserved + est > o.capUsd) await new Promise((r) => setTimeout(r, 200));
      if (spent + reserved + est > o.capUsd) {
        row.error = `cap $${o.capUsd} reached`;
      } else {
        const hold = est;
        reserved += hold;
        inFlight++;
        try {
          const game = prepare(task, join(o.out, ".work", task.id, task.base));
          const measure = await o.measureFor(game, join(o.out, ".work", task.id, "measure"));
          const card = o.kitCard?.(game);
          const r = await o.write({ gameDir: game, task: task.request, acceptance: acceptanceLines(task), ...(card ? { kitCard: card } : {}), measure, log: (l) => log(`[${task.id}] ${l}`) });
          row.costUsd = r.usage.costUsd;
          row.measures = r.measures;
          spent += r.usage.costUsd;
          est = Math.max(floor, seen ? Math.max(est, r.usage.costUsd) : r.usage.costUsd || est);
          seen = true;
          if (r.contract) {
            row.ok = true;
            writeFileSync(join(dir, "contract.json"), JSON.stringify(r.contract, null, 2) + "\n");
          } else row.error = r.error ?? "no contract";
          log(`BLINDCONTRACT ${JSON.stringify({ task: task.id, costUsd: row.costUsd, measures: row.measures, error: row.error, contract: r.contract })}`);
        } catch (err) {
          row.error = (err as Error).message.replace(/\s+/g, " ").slice(0, 300);
        } finally {
          reserved -= hold;
          if (--inFlight === 0) reserved = 0; // no float residue once nothing is in flight
        }
      }
      writeFileSync(join(dir, "result.json"), JSON.stringify(row, null, 2) + "\n");
      log(`[contract-write] ${task.id}: ${row.ok ? "contract" : `none (${row.error})`} $${row.costUsd.toFixed(3)}, ${row.measures} measure run(s); spent $${spent.toFixed(2)} of $${o.capUsd}`);
      rows.push(row);
    }
  }));
  rmSync(join(o.out, ".work"), { recursive: true, force: true });
  return { rows, costUsd: spent };
}

/** The real measure: build the unchanged game once (the gates' build check), then replay scenarios on it. */
async function realMeasureFor(): Promise<MeasureFor> {
  const { evalGates } = await import("./engine.ts");
  const { StoredReviewer } = await import("./replay.ts");
  const { scenarioOutcome } = await import("../../../server/gates/src/contract.ts");
  return async (gameDir, scratch) => {
    const { engine, checks } = evalGates(gameDir, { allowUnisolated: process.env.BP_ALLOW_UNISOLATED === "1" }, new StoredReviewer(true));
    const build = await checks.run(gameDir, join(scratch, "build"));
    if (!build.ok) throw new Error(`the unchanged game did not build (${build.steps.filter((s) => !s.ok).map((s) => s.name).join(", ")})`);
    const pt = engine.playtester!(checks);
    return async (scenario, n): Promise<Measured> => {
      const out = join(scratch, `run-${n}`);
      const r = await pt.demo!(gameDir, out, scenario, join(out, "scenario.json"));
      const o = scenarioOutcome(r);
      return {
        ok: o.ok,
        results: r.demo.results.map((x) => ({ label: x.label, ok: x.ok, detail: x.detail })),
        errors: r.errors.slice(0, 5).map((e) => e.slice(0, 200)),
        ...(o.broken ? { broken: o.broken.slice(0, 300) } : {}),
      };
    };
  };
}

export async function contractWriteRun(o: { out: string; tasks?: string[]; capUsd?: number; jobs?: number; docs?: boolean; log?: (l: string) => void }): Promise<number> {
  const log = o.log ?? ((l: string) => console.log(l));
  if (!process.env.ANTHROPIC_API_KEY) {
    process.stderr.write("worker-eval contract-write: ANTHROPIC_API_KEY is not set (this command calls the model)\n");
    return 2;
  }
  const tasks = loadTasks(o.tasks);
  const bases = loadBases();
  for (const t of tasks) ensureFetched(bases[t.base]);
  const { ClaudeContractWriter } = await import("../../../server/harness/src/contractwriter.ts");
  const { formatCard, kitCardFor } = await import("../../../server/harness/src/kitcards.ts");
  const perTask = 0.45;
  const writer = new ClaudeContractWriter(30, perTask);
  const capUsd = o.capUsd ?? 5;
  mkdirSync(o.out, { recursive: true });
  const res = await writeContracts({
    tasks, out: o.out, capUsd, jobs: o.jobs ?? 2, maxTaskUsd: perTask, write: (i) => writer.write(i), measureFor: await realMeasureFor(),
    kitCard: (g) => formatCard(kitCardFor(g)) || undefined, log,
  });
  const written = res.rows.filter((r) => r.ok).length;
  writeFileSync(join(o.out, "contract-write.json"), JSON.stringify(res, null, 2) + "\n");
  log(`[contract-write] ${written} of ${tasks.length} contracts written, $${res.costUsd.toFixed(2)} of $${capUsd}`);
  if (o.docs !== false && res.costUsd > 0) {
    appendSpend({ date: new Date().toISOString().slice(0, 10), suite: "contract-write (blind contracts, lead model)", task: "T-95", usd: res.costUsd, result: `${written} of ${tasks.length} contracts written` });
  }
  return 0;
}
