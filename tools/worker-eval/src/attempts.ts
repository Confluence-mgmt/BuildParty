// T-92 replayable attempts: for every eval task, a correct attempt (the
// reference solution, plus the input demo a worker would write) and 1 or 2
// plausible wrong ones (look done, fail the hidden verifier). Stored under
// evals/worker/tasks/<id>/attempts/<slug>/ so `worker-eval wrong-set` can
// label them and hand them to T-93's $0 gate replay, and `wrong-set-score`
// can score the gates' precision and recall against the verifier's labels.
//
//   attempt.json   AttemptSchema below
//   changes.diff   optional: applied on the task's base (after the reference when `reference` is true)
//   demo.json      optional: the worker-style input demo, put at .buildparty/demos/<task id>.json
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { applyDiff, prepareBase } from "./bases.ts";
import type { Base, Task } from "./tasks.ts";

/**
 * How a wrong attempt is wrong (the kinds T-92 asked for):
 *   wrong-value  the right knob turned to the wrong amount (2x for 1.5x, 5 XP for 3)
 *   partial      half the job (the label but not its update, the lives but not the hearts)
 *   regression   the asked change done, a neighbouring behaviour broken
 *   wrong-target a plausible but wrong place (the walk speed instead of the run, the HUD's other label)
 *   no-op        nothing that matters changed, with a demo that passes anyway
 */
export const FLAWS = ["wrong-value", "partial", "regression", "wrong-target", "no-op"] as const;
export type Flaw = (typeof FLAWS)[number];

export const AttemptSchema = z
  .strictObject({
    /** What the hidden verifier must say about it; `wrong-set` refuses a set whose labels are wrong. */
    expect: z.enum(["correct", "wrong"]),
    /** Apply the task's reference/changes.diff first. */
    reference: z.boolean().default(false),
    flaw: z.enum(FLAWS).optional(),
    /** Use another attempt's demo.json (the worker wrote one demo for what it believed it built). */
    demo_from: z.string().regex(/^[a-z0-9][a-z0-9-]{1,40}$/).optional(),
    /** One plain sentence: what the attempt does and why a gate might take it for done. */
    note: z.string().min(10).max(400),
  })
  .superRefine((a, ctx) => {
    if (a.expect === "wrong" && !a.flaw) ctx.addIssue({ code: "custom", message: "a wrong attempt names its flaw" });
    if (a.expect === "correct" && a.flaw) ctx.addIssue({ code: "custom", message: "a correct attempt has no flaw" });
  });

export type Attempt = z.infer<typeof AttemptSchema> & {
  task: string;
  slug: string;
  dir: string;
  diff?: string;
  demo?: string;
};

export const ATTEMPTS_DIR = "attempts";
/**
 * T-95 held-out wrong attempts (slug `held-...`): 2 per task, written after
 * the v2 contract prompt was tuned, so no contract prompt or hand contract
 * has seen them. Score blind contracts on them with `wrong-set --attempts reference,held-`.
 */
export const HELD_OUT = "held-";
export const SLUG = /^[a-z0-9][a-z0-9-]{1,40}$/;

/** A task's stored attempts, sorted with `reference` first. Throws on a malformed one. */
export function loadAttempts(task: Pick<Task, "id" | "dir">): Attempt[] {
  const root = join(task.dir, ATTEMPTS_DIR);
  if (!existsSync(root)) return [];
  const out: Attempt[] = [];
  for (const slug of readdirSync(root).sort()) {
    const dir = join(root, slug);
    if (!statSync(dir).isDirectory()) continue;
    if (!SLUG.test(slug)) throw new Error(`${task.id}: attempt folder ${slug} is not a slug`);
    const file = join(dir, "attempt.json");
    if (!existsSync(file)) throw new Error(`${task.id}/${slug}: missing attempt.json`);
    let raw;
    try {
      raw = AttemptSchema.parse(JSON.parse(readFileSync(file, "utf8")));
    } catch (e) {
      throw new Error(`${task.id}/${slug}: ${(e as Error).message}`);
    }
    const diff = existsSync(join(dir, "changes.diff")) ? join(dir, "changes.diff") : undefined;
    const own = existsSync(join(dir, "demo.json")) ? join(dir, "demo.json") : undefined;
    if (own && raw.demo_from) throw new Error(`${task.id}/${slug}: has demo.json and demo_from`);
    const borrowed = raw.demo_from ? join(root, raw.demo_from, "demo.json") : undefined;
    if (borrowed && !existsSync(borrowed)) throw new Error(`${task.id}/${slug}: demo_from ${raw.demo_from} has no demo.json`);
    const demo = own ?? borrowed;
    if (!raw.reference && !diff && !demo) throw new Error(`${task.id}/${slug}: changes nothing (no reference, changes.diff or demo.json)`);
    out.push({ ...raw, task: task.id, slug, dir, ...(diff ? { diff } : {}), ...(demo ? { demo } : {}) });
  }
  return out.sort((a, b) => (a.slug === "reference" ? -1 : b.slug === "reference" ? 1 : a.slug.localeCompare(b.slug)));
}

/** The game files a git diff touches. */
export function diffFiles(diff: string): string[] {
  return [...diff.matchAll(/^diff --git a\/(\S+) b\/\S+$/gm)].map((m) => m[1]);
}

/** The rules every task's attempt set follows (checked by the unit tests, no Godot). */
export function attemptSetProblems(task: Pick<Task, "id" | "mechanic">, attempts: Attempt[]): string[] {
  const p: string[] = [];
  const ref = attempts.find((a) => a.slug === "reference");
  if (!ref) p.push("no attempts/reference");
  else {
    if (ref.expect !== "correct" || !ref.reference) p.push("attempts/reference must expect correct with reference: true");
    if (ref.diff && diffFiles(readFileSync(ref.diff, "utf8")).some((f) => f !== "project.godot"))
      p.push("attempts/reference may add only project.godot input actions (so its demo can press the new key) to the reference solution");
  }
  const wrong = attempts.filter((a) => a.expect === "wrong" && !a.slug.startsWith(HELD_OUT));
  if (wrong.length < 1 || wrong.length > 2) p.push(`has ${wrong.length} wrong attempts (want 1 or 2)`);
  const held = attempts.filter((a) => a.slug.startsWith(HELD_OUT));
  if (held.length && (held.length !== 2 || held.some((a) => a.expect !== "wrong")))
    p.push(`has ${held.length} held-out attempts (want 2, both wrong)`);
  if (task.mechanic) for (const a of attempts) if (!a.demo) p.push(`${a.slug}: a mechanic task's attempt carries an input demo (the gates require one)`);
  return p;
}

/** The demo file the gates read for this task. */
export const demoPath = (gameDir: string, taskId: string) => join(gameDir, ".buildparty", "demos", `${taskId}.json`);

/** The task's base with the attempt applied: reference, changes.diff, then the demo. */
export function prepareAttempt(task: Task, bases: Record<string, Base>, attempt: Attempt, dest: string): string {
  prepareBase(task, bases, dest);
  if (attempt.reference) applyDiff(dest, task.reference);
  if (attempt.diff) applyDiff(dest, attempt.diff);
  if (attempt.demo) {
    const to = demoPath(dest, task.id);
    mkdirSync(join(to, ".."), { recursive: true });
    copyFileSync(attempt.demo, to);
  }
  return dest;
}
