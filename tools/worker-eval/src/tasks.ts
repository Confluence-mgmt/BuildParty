// The task set: evals/worker/bases.json and one folder per task under
// evals/worker/tasks/<id>/ (task.json, verifier/check.gd, reference/changes.diff,
// optional setup.diff). Loaded and checked here, with no Godot and no models.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { BASES_FILE, REPO_ROOT, TASKS_DIR } from "./paths.ts";

/** T-47's evidence contract: every acceptance criterion says how it is shown. */
export const EVIDENCE = ["demo", "shot", "probe", "test", "visible"] as const;
export const KINDS = ["mechanic", "tuning", "ui", "bugfix", "asset"] as const;

export const BaseSchema = z.strictObject({
  /** Folder of the game, relative to the repo root. */
  source: z.string().min(1),
  /** scripts/vendor/sync.sh source to fetch first (on-demand Summer templates). */
  fetch: z.string().optional(),
  /** Batch 6's studio kit name or the party kit slug, for the docs. */
  kit: z.string(),
  /** Godot 2D or 3D, for the docs. */
  dims: z.enum(["2d", "3d"]),
});
export type Base = z.infer<typeof BaseSchema>;
export const BasesSchema = z.record(z.string().regex(/^[a-z0-9-]+$/), BaseSchema);

export const AcceptanceSchema = z.strictObject({
  text: z.string().min(8),
  evidence: z.enum(EVIDENCE),
});

export const TaskSchema = z.strictObject({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{2,47}$/),
  base: z.string(),
  kind: z.enum(KINDS),
  /** Does it add or change a mechanic (so the gates want an input demo)? */
  mechanic: z.boolean(),
  /** What a friend would say to their buddy. This and acceptance are all the worker sees. */
  request: z.string().min(10),
  acceptance: z.array(AcceptanceSchema).min(1).max(6),
  /** Where it came from: T-08c fixture, batch 6 task, or new. */
  origin: z.string().min(3),
  /** Seconds of game time the hidden verifier may take (default 60). */
  maxSeconds: z.number().int().min(5).max(300).optional(),
});
export type Task = z.infer<typeof TaskSchema> & {
  dir: string;
  check: string;
  reference: string;
  setup?: string;
  /** T-95: contract.json, the plan-time checkable contract the gates replay (server/gates/src/contract.ts). */
  contract?: string;
};

export function loadBases(file = BASES_FILE): Record<string, Base> {
  return BasesSchema.parse(JSON.parse(readFileSync(file, "utf8")));
}

/** Every task (sorted by id), or only `only` ids. Throws on any malformed task. */
export function loadTasks(only?: string[], dir = TASKS_DIR, bases = loadBases()): Task[] {
  const ids = readdirSync(dir).filter((n) => statSync(join(dir, n)).isDirectory()).sort();
  const tasks: Task[] = [];
  const problems: string[] = [];
  for (const id of ids) {
    const tdir = join(dir, id);
    try {
      const raw = TaskSchema.parse(JSON.parse(readFileSync(join(tdir, "task.json"), "utf8")));
      if (raw.id !== id) throw new Error(`id ${raw.id} does not match its folder`);
      if (!bases[raw.base]) throw new Error(`unknown base ${raw.base}`);
      const check = join(tdir, "verifier/check.gd");
      const reference = join(tdir, "reference/changes.diff");
      for (const f of [check, reference]) if (!existsSync(f)) throw new Error(`missing ${f.slice(tdir.length + 1)}`);
      const setup = existsSync(join(tdir, "setup.diff")) ? join(tdir, "setup.diff") : undefined;
      if (raw.kind === "bugfix" && !setup) throw new Error("a bugfix task needs setup.diff (the bug)");
      if (!/func run\(v\b/.test(readFileSync(check, "utf8"))) throw new Error("verifier/check.gd has no func run(v)");
      const contract = existsSync(join(tdir, "contract.json")) ? join(tdir, "contract.json") : undefined;
      tasks.push({ ...raw, dir: tdir, check, reference, setup, ...(contract ? { contract } : {}) });
    } catch (e) {
      problems.push(`${id}: ${(e as Error).message}`);
    }
  }
  if (problems.length) throw new Error(`bad eval tasks:\n- ${problems.join("\n- ")}`);
  if (!only?.length) return tasks;
  const missing = only.filter((id) => !tasks.some((t) => t.id === id));
  if (missing.length) throw new Error(`no such eval task: ${missing.join(", ")}`);
  return tasks.filter((t) => only.includes(t.id));
}

/** The words the worker sees: the request, then the criteria with their evidence types. */
export function acceptanceLines(t: Pick<Task, "acceptance">): string[] {
  return t.acceptance.map((a) => `${a.evidence}: ${a.text}`);
}

export function baseDir(b: Base): string {
  return join(REPO_ROOT, b.source);
}
