// `studio new "<idea>"`: one sentence to a playable web build (T-08).
//
//   1. T-06 question flow in auto mode: the idea answers the pitch, every
//      other question takes its recommended default. Writes .buildparty/.
//   2. Copy the chosen genre kit into games/<slug>/ (plan.kit.setup), then
//      normalize it for the web (scripts/game/normalize.py: stretch mode,
//      GL Compatibility, Web preset).
//   3. Each plan.json task through the T-05 harness with the T-07 gates
//      (build check, playtest, reviewer, merge), in order, under one game
//      budget and one deadline. A task that fails is reported and skipped;
//      the game keeps its last passing state.
//   4. Web export (scripts/ci/export-web.sh) and a summary (summary.md,
//      summary.json) with the brief, tasks, gates, cost, time and screenshots.
//
// Deploying the export and opening the PR is the studio workflow's job
// (.github/workflows/studio.yml), where the Cloudflare and GitHub tokens live.
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import type { FlowModel } from "../../flow/src/model.ts";
import { writeOutputs } from "../../flow/src/outputs.ts";
import { runScript } from "../../flow/src/script.ts";
import type { BuildPlan } from "../../flow/src/types.ts";
import type { HarnessResult } from "../../harness/src/types.ts";
import { engineOf, getEngine } from "../../engines/registry.ts";

export const REPO_ROOT = resolve(import.meta.dirname, "../../..");

export const DEFAULTS = {
  /** Whole game: every harness task together. Flow spend (under $1) is on top. */
  budgetUsd: 8,
  /** One plan task (lead, worker attempts, reviewer). */
  taskUsd: 2,
  /** One worker attempt. */
  workerUsd: 1,
  attempts: 2,
  /** No new task starts after this many minutes, so the export and deploy fit in the hour. */
  deadlineMinutes: 45,
  /** A task is not started with less than this left in the game budget. */
  minTaskUsd: 0.5,
};

export interface StudioOptions {
  idea: string;
  slug?: string;
  repoRoot?: string;
  outDir?: string;
  budgetUsd?: number;
  taskUsd?: number;
  workerUsd?: number;
  attempts?: number;
  deadlineMinutes?: number;
  /** Run only the first n plan tasks. */
  maxTasks?: number;
}

export interface HarnessCall {
  gameDir: string;
  task: string;
  /** The plan task's id: names its input demo (.buildparty/demos/<id>.json, T-08c). */
  taskId?: string;
  /** From the plan: the task adds or changes a mechanic, so its demo is required. */
  mechanic?: boolean;
  acceptance: string[];
  caps: { taskUsd: number; workerUsd: number };
  attempts: number;
  artifactsDir: string;
}

/** The gates on the untouched kit, before any model spend. */
export interface BaselineResult {
  ok: boolean;
  /** Plain words: which gate failed and why. */
  reason?: string;
  /** Log tail of the failing gate. */
  details?: string;
}

export interface StudioDeps {
  /**
   * Build check and playtest on the kit as copied (no model, $0). A kit that
   * fails here fails every task, so the run stops before spending anything.
   */
  baseline?: (gameDir: string, outDir: string) => Promise<BaselineResult>;
  /** Flow model (Sonnet questions, Opus brief); undefined = built-in questions and brief. */
  model?: FlowModel;
  /** One plan task through the harness with the gates. */
  harness: (call: HarnessCall) => Promise<HarnessResult>;
  /** Run a trusted shell step in the repo root (kit setup, normalize, export). */
  sh?: (cmd: string, args: string[], cwd: string) => { ok: boolean; output: string };
  now?: () => number;
  log?: (line: string) => void;
}

export type TaskStatus = "passed" | "failed" | "skipped";

export interface TaskSummary {
  id: string;
  title: string;
  status: TaskStatus;
  /** Why it failed or was skipped, in plain words. */
  reason?: string;
  failedGate?: string;
  costUsd: number;
  minutes: number;
  attempts: number;
  gates?: string;
  screenshot?: string;
  artifacts?: string;
}

export interface StudioSummary {
  idea: string;
  slug: string;
  game: string;
  title?: string;
  pitch?: string;
  genre?: string;
  kit?: string;
  /** passed: every task and the export passed. partial: playable, some tasks failed or skipped. failed: no playable build. */
  status: "passed" | "partial" | "failed";
  error?: string;
  tasks: TaskSummary[];
  costUsd: number;
  budgetUsd: number;
  minutes: number;
  export: { ok: boolean; dir?: string; log?: string };
  screenshots: string[];
  outDir: string;
}

const STOP = new Set([
  "a", "an", "the", "game", "games", "where", "you", "your", "that", "with", "of", "to", "and", "in", "on", "is",
  "are", "who", "which", "for", "about", "my", "i", "want", "make", "me", "some", "it", "its", "as", "at", "by",
  "from", "into", "can", "be", "lets", "let", "like", "one", "this", "something",
]);

/** A short games/<slug> name from the idea: the first few meaningful words. */
export function slugify(idea: string): string {
  const words = idea.toLowerCase().replace(/['’]/g, "").split(/[^a-z0-9]+/).filter((w) => w && !STOP.has(w));
  let slug = "";
  for (const w of words) {
    const next = slug ? `${slug}-${w}` : w;
    if (next.length > 28) continue;
    slug = next;
    if (slug.split("-").length >= 4) break;
  }
  return slug.length >= 3 && !RESERVED.has(slug) ? slug : `my-${slug || "game"}`.slice(0, 28).replace(/-+$/, "");
}

export const SLUG = /^[a-z0-9][a-z0-9-]{1,39}$/;
/** Names the preview site uses for itself (build_site.py --app serves /studio/). */
export const RESERVED = new Set(["studio", "smoke", "index", "manifest"]);

/** The first free games/<slug>, <slug>-2, <slug>-3, ... for a slug made from the idea. */
export function freeSlug(repo: string, slug: string): string {
  for (let n = 1; n < 100; n++) {
    const s = n === 1 ? slug : `${slug}-${n}`;
    if (!existsSync(join(repo, "games", s))) return s;
  }
  return `${slug}-${Date.now()}`;
}

// plan.kit.setup is written by our own flow code (src/outputs.ts buildPlan),
// never by a model; still, only run the exact shape it writes.
const KIT_SETUP = /^(scripts\/vendor\/sync\.sh fetch summer-template-([a-z0-9-]+) && )?cp -r vendor\/summer\/templates\/([a-z0-9-]+)\/\. (games\/[a-z0-9-]+)\/$/;

export function checkKitSetup(setup: string, game: string): void {
  const m = KIT_SETUP.exec(setup);
  if (!m || m[4] !== game || (m[2] !== undefined && m[2] !== m[3])) {
    throw new Error(`unexpected kit setup command in plan.json: ${setup}`);
  }
}

function defaultSh(cmd: string, args: string[], cwd: string) {
  const r = spawnSync(cmd, args, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, env: process.env });
  return { ok: r.status === 0, output: `${r.stdout ?? ""}${r.stderr ?? ""}${r.error ? String(r.error) : ""}` };
}

const round = (n: number) => Math.round(n * 100) / 100;
const tail = (s: string, n = 30) => s.trim().split("\n").slice(-n).join("\n");

/**
 * The part of a gate's feedback that says what broke: the gate's reason, the
 * build log tail and known debug-log entries. The debugger instructions that
 * follow ("How to fix it:") are the same every time, so they are left out.
 */
export function feedbackHead(feedback: string, n = 80): string {
  const cut = feedback.indexOf("\nHow to fix it:");
  const head = (cut >= 0 ? feedback.slice(0, cut) : feedback).trim().split("\n");
  // Over the cap: keep the opening reason and the end, where build errors usually are.
  if (head.length <= n) return head.join("\n");
  const top = Math.min(10, n);
  return [...head.slice(0, top), `... (${head.length - n} lines left out)`, ...head.slice(head.length - (n - top))].join("\n");
}

export async function studioNew(opts: StudioOptions, deps: StudioDeps): Promise<StudioSummary> {
  const repo = resolve(opts.repoRoot ?? REPO_ROOT);
  const now = deps.now ?? Date.now;
  const sh = deps.sh ?? defaultSh;
  const log = deps.log ?? ((l: string) => process.stderr.write(`${l}\n`));
  const started = now();
  const minutes = () => round((now() - started) / 60000);
  const budgetUsd = opts.budgetUsd ?? DEFAULTS.budgetUsd;
  const taskUsd = opts.taskUsd ?? DEFAULTS.taskUsd;
  const workerUsd = Math.min(opts.workerUsd ?? DEFAULTS.workerUsd, taskUsd);
  const deadline = opts.deadlineMinutes ?? DEFAULTS.deadlineMinutes;
  const idea = opts.idea.trim().replace(/\s+/g, " ");
  const slug = opts.slug ?? freeSlug(repo, slugify(idea));
  const slugOk = SLUG.test(slug) && !RESERVED.has(slug);
  const game = `games/${slug}`;
  const gameDir = join(repo, game);
  const outDir = resolve(opts.outDir ?? join(repo, "build/studio", slugOk ? slug : "invalid-name"));
  const summary: StudioSummary = {
    idea, slug, game, status: "failed", tasks: [], costUsd: 0, budgetUsd, minutes: 0,
    export: { ok: false }, screenshots: [], outDir,
  };
  const done = (error?: string): StudioSummary => {
    if (error) {
      summary.error = error;
      log(`[studio] stopped: ${error}`);
    }
    summary.costUsd = round(summary.tasks.reduce((s, t) => s + t.costUsd, 0));
    summary.minutes = minutes();
    if (!error && summary.export.ok) {
      summary.status = summary.tasks.length && summary.tasks.every((t) => t.status === "passed") ? "passed" : "partial";
    }
    mkdirSync(outDir, { recursive: true });
    writeFileSync(join(outDir, "summary.json"), JSON.stringify(summary, null, 2) + "\n");
    writeFileSync(join(outDir, "summary.md"), renderSummary(summary, repo));
    return summary;
  };

  if (!idea) return done("the idea is empty: describe the game in one sentence");
  if (idea.length > 500) return done("the idea is too long: keep it to one sentence (500 characters)");
  if (!SLUG.test(slug)) return done(`game name "${slug}" must be lower-case letters, digits and dashes (2 to 40)`);
  if (RESERVED.has(slug)) return done(`game name "${slug}" is reserved by the preview site: pick another name (slug)`);
  if (existsSync(gameDir)) return done(`${game} already exists: pick another name (slug)`);
  mkdirSync(outDir, { recursive: true });

  // 1. Flow, auto mode.
  log(`[studio] ${game}: question flow (auto: recommended defaults)`);
  let plan: BuildPlan;
  try {
    const run = await runScript({ game, answers: [idea] }, { model: deps.model });
    writeOutputs(gameDir, run.outputs);
    const transcript = run.transcript.map((t) =>
      `Q (${t.question.phase} ${t.question.number}/${t.question.total}): ${t.question.text}\nA: ${t.answer || `(default) ${t.question.recommendedLabel ?? t.question.recommended}`}` +
      (t.reply.redirect ? `\n! ${t.reply.redirect}` : ""));
    writeFileSync(join(outDir, "flow.txt"), transcript.join("\n\n") + "\n");
    plan = run.outputs.plan;
    summary.title = run.outputs.gameSoul.name;
    summary.pitch = run.outputs.gameSoul.pitch;
    summary.genre = run.outputs.gameSoul.genre;
    summary.kit = plan.kit.slug;
    for (const f of ["GameSoul.md", "style-bible.md", "plan.json"]) copyFileSync(join(gameDir, ".buildparty", f), join(outDir, f));
  } catch (e) {
    return done(`the question flow failed: ${(e as Error).message}`);
  }

  // 2. Kit, then normalize for the web.
  log(`[studio] kit ${plan.kit.slug}: ${plan.kit.setup}`);
  try {
    checkKitSetup(plan.kit.setup, game);
  } catch (e) {
    return done((e as Error).message);
  }
  const kit = sh("bash", ["-c", plan.kit.setup], repo);
  writeFileSync(join(outDir, "kit.log"), kit.output);
  if (!kit.ok || !getEngine(engineOf(plan)).isGameDir(gameDir)) {
    return done(`copying the ${plan.kit.slug} kit failed:\n${tail(kit.output, 15)}`);
  }
  const norm = sh("python3", ["scripts/game/normalize.py", game], repo);
  writeFileSync(join(outDir, "normalize.log"), norm.output);
  if (!norm.ok) return done(`the kit could not be set up for the web:\n${tail(norm.output, 15)}`);

  // 2b. Baseline: the gates on the untouched kit.
  if (deps.baseline) {
    log(`[studio] baseline: build check and playtest on the untouched kit ($0)`);
    let b: BaselineResult;
    try {
      b = await deps.baseline(gameDir, join(outDir, "baseline"));
    } catch (e) {
      b = { ok: false, reason: `the baseline check crashed: ${(e as Error).message}` };
    }
    writeFileSync(join(outDir, "baseline.txt"), `${b.ok ? "PASS" : "FAIL"} ${b.reason ?? ""}\n${b.details ?? ""}\n`);
    if (!b.ok) {
      log(`[studio] baseline FAIL: ${b.reason ?? ""}\n${tail(b.details ?? "", 40)}`);
      return done(`the ${plan.kit.slug} kit fails the gates before any change, so every task would fail ` +
        `(nothing spent on tasks):\n${b.reason ?? ""}\n${tail(b.details ?? "", 25)}`);
    }
    log(`[studio] baseline PASS`);
  }

  // 3. Plan tasks through the harness with the gates.
  const tasks = plan.tasks.slice(0, opts.maxTasks ?? plan.tasks.length);
  for (const [i, t] of tasks.entries()) {
    const spent = summary.tasks.reduce((s, x) => s + x.costUsd, 0);
    const left = round(budgetUsd - spent);
    const base: TaskSummary = { id: t.id, title: t.title, status: "skipped", costUsd: 0, minutes: 0, attempts: 0 };
    if (minutes() >= deadline) {
      summary.tasks.push({ ...base, reason: `not started: the ${deadline}-minute deadline passed` });
      continue;
    }
    if (left < DEFAULTS.minTaskUsd) {
      summary.tasks.push({ ...base, reason: `not started: $${left.toFixed(2)} left of the $${budgetUsd} game budget` });
      continue;
    }
    const failedDeps = t.dependsOn.filter((d) => summary.tasks.find((x) => x.id === d)?.status !== "passed");
    const t0 = now();
    const cap = round(Math.min(taskUsd, left));
    log(`[studio] task ${i + 1}/${tasks.length} ${t.id} ${t.title} (cap $${cap})`);
    let r: HarnessResult | undefined;
    let err: string | undefined;
    try {
      r = await deps.harness({
        gameDir, task: `${t.task}\nRead .buildparty/GameSoul.md and .buildparty/style-bible.md first.`,
        taskId: t.id, mechanic: t.mechanic, acceptance: t.acceptance, caps: { taskUsd: cap, workerUsd: Math.min(workerUsd, cap) },
        attempts: opts.attempts ?? DEFAULTS.attempts, artifactsDir: join(outDir, "tasks", t.id),
      });
    } catch (e) {
      err = (e as Error).message;
    }
    const passed = r?.status === "passed";
    const shot = r?.artifacts.screenshot;
    const ts: TaskSummary = {
      ...base,
      status: passed ? "passed" : "failed",
      costUsd: round(r?.cost.usd ?? 0),
      minutes: round((now() - t0) / 60000),
      attempts: r?.attempts.length ?? 0,
      failedGate: r?.failedGate,
      gates: lastJudged(r?.attempts)?.gates?.map((g) => `${g.gate}:${g.skipped ? "skip" : g.ok ? "pass" : "fail"}`).join(" "),
      screenshot: shot,
      artifacts: r?.artifacts.dir,
    };
    if (!passed) {
      // The whole report (each attempt, gate and reason) goes to the run log; the summary keeps one line.
      // T-54b: a repair round that changed nothing is not re-gated, so report the last round the gates judged.
      const last = lastJudged(r?.attempts);
      log(`[studio] ${t.id} failure report:\n${err ?? r?.failureReport ?? r?.error ?? ""}` +
        (last?.gates?.length ? `\n[studio] ${t.id} gates: ${last.gates.map((g) => `${g.gate} ${g.skipped ? "skip" : g.ok ? "pass" : `FAIL (${g.reason ?? ""})`}`).join("; ")}` : "") +
        (last?.feedback ? `\n[studio] ${t.id} last feedback:\n${feedbackHead(last.feedback)}` : ""));
      const gateReason = last?.feedback?.split("\n")[0];
      ts.reason = err ?? (gateReason ? `${firstLine(gateReason)}` : firstLine(r?.failureReport ?? r?.error ?? r?.status ?? "failed"));
      if (failedDeps.length) ts.reason += ` (it builds on ${failedDeps.join(", ")}, which did not pass)`;
    }
    if (shot && existsSync(shot)) {
      const keep = join(outDir, "screenshots", `${t.id}.png`);
      mkdirSync(join(outDir, "screenshots"), { recursive: true });
      copyFileSync(shot, keep);
      summary.screenshots.push(keep);
      ts.screenshot = keep;
    }
    summary.tasks.push(ts);
    log(`[studio] ${t.id} ${ts.status} $${ts.costUsd} ${ts.minutes} min${ts.reason ? `: ${ts.reason}` : ""}`);
  }

  // 4. Web export: the same script CI and the preview use.
  log(`[studio] web export`);
  const ex = sh("scripts/ci/export-web.sh", [game], repo);
  const exportLog = join(outDir, "export-web.log");
  writeFileSync(exportLog, ex.output);
  const webDir = join(repo, "build/ci", slug, "web");
  summary.export = { ok: ex.ok && existsSync(join(webDir, "index.html")), dir: webDir, log: exportLog };
  if (!summary.export.ok) return done(`the web export failed:\n${tail(ex.output, 15)}`);
  return done();
}

function firstLine(s: string): string {
  const l = s.trim().split("\n").find((x) => x.trim()) ?? s;
  return l.length > 300 ? `${l.slice(0, 297)}...` : l;
}

const STATUS_WORD = { passed: "PASS", failed: "FAIL", skipped: "SKIP" } as const;

export function renderSummary(s: StudioSummary, repo = REPO_ROOT): string {
  const rel = (p: string) => relative(repo, p) || p;
  const head = s.status === "passed" ? "Playable, every task passed" : s.status === "partial" ? "Playable, some tasks did not pass" : "No playable build";
  const lines = [
    `## Studio run: ${s.title ?? s.slug}`,
    "",
    `**${head}.** ${s.minutes} min, $${s.costUsd.toFixed(2)} of the $${s.budgetUsd} game budget (question flow not metered, under $1).`,
    "",
    `- Idea: ${s.idea}`,
    `- Game: \`${s.game}\`${s.kit ? ` from kit \`${s.kit}\`` : ""}${s.genre ? ` (${s.genre})` : ""}`,
  ];
  if (s.pitch) lines.push(`- Brief: ${s.pitch}`);
  if (s.error) lines.push("", "### What stopped the run", "", "```text", s.error, "```");
  if (s.tasks.length) {
    lines.push("", "| Task | Result | Gates | Cost | Minutes | Note |", "|---|---|---|---|---|---|");
    for (const t of s.tasks) {
      const note = (t.reason ?? "").replace(/\|/g, "/").replace(/\n/g, " ");
      lines.push(`| ${t.id} ${t.title} | ${STATUS_WORD[t.status]} | ${t.gates ?? ""} | $${t.costUsd.toFixed(2)} | ${t.minutes} | ${note} |`);
    }
  }
  lines.push("", `Web export: ${s.export.ok ? "ok" : "not built"}.`);
  if (s.screenshots.length) lines.push(`Screenshots: ${s.screenshots.map((p) => `\`${rel(p)}\``).join(", ")}.`);
  return lines.join("\n") + "\n";
}

/** T-54b: the last attempt the gates judged (a repair round that changed nothing is not re-gated), else the last one. */
function lastJudged<T extends { gates?: unknown[] }>(attempts: T[] | undefined): T | undefined {
  if (!attempts) return undefined;
  for (let i = attempts.length - 1; i >= 0; i--) if (attempts[i].gates?.length) return attempts[i];
  return attempts.at(-1);
}
