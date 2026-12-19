// T-47 plan lint (items 7, 8, 8b; research R4, RS-5): every acceptance check
// of a party plan must name the evidence the reviewer will judge it from, and
// every task must be small enough to land in one sitting.
//
// Evidence types (the "evidence contract"):
//   demo:<expectation>  a T-08c input-demo expectation (state at a time)
//   shot:<label>        something a labelled screenshot shows
//   probe:<name>        a state probe the playtester measures (a node property)
//   test:<name>         a named test the build gate runs
//   visible:<fact>      a fact any playtest screenshot shows
//
// Code tags what it can (a "demo: ..." prefix, or words that clearly point at
// one type); a check that maps to no evidence type ("music started", "feels
// fun", "the log says ...") goes to Haiku for one rewrite, and is rejected if
// the rewrite still maps to nothing. Without a model, audio checks become a
// probe and the rest are rejected. Borrowed from: Anthropic's "sprint
// contract" (generator and evaluator agree how done is verified before work),
// PR 70's visible-only planner rule; see docs/features/ai-workers.md.
import { unseeableCriterion } from "../../../harness/src/harness.ts";
import type { PartyPlan, PartyTask } from "./producer.ts";

export const EVIDENCE_TYPES = ["demo", "shot", "probe", "test", "visible"] as const;
export type EvidenceType = (typeof EVIDENCE_TYPES)[number];

/** RS-5 size limits, from the batch data (docs/decisions/0047-real-workers.md). */
export const LIMITS = {
  /** Tasks per sprint. */
  minTasks: 3,
  maxTasks: 8,
  /** Files one task may plan to touch (batch 6 and 7: every accepted task touched 1 to 3). */
  maxFiles: 4,
  /** Acceptance checks per task (one visible change has a few checks, not a list of features). */
  maxChecks: 5,
} as const;

const TAG = /^\s*(demo|shot|probe|test|visible)\s*:\s*/i;

/** "demo: the player rises" -> { evidence: "demo", text: "the player rises" }. */
export function parseTagged(a: string): { evidence?: EvidenceType; text: string } {
  const m = a.match(TAG);
  if (!m) return { text: a.trim() };
  return { evidence: m[1].toLowerCase() as EvidenceType, text: a.slice(m[0].length).trim() };
}

export const tagged = (evidence: EvidenceType, text: string) => `${evidence}: ${text}`;

const AUDIO = /\b(music|song|soundtrack|sound|sfx|audio|plays? (a|the) (sound|tune|jingle)|beep|chime|hear|heard|noise)\b/i;
const SUBJECTIVE = /\b(fun|feels?|feeling|satisfying|polished|juicy|engaging|intuitive|enjoyable|exciting|nice|cool|good|better|great|smooth(er|ly)?|natural|responsive)\b/i;
const DEMO_WORDS = /\b(press(es|ed|ing)?|hold(s|ing)?|tap(s|ped)?|after (pressing|jumping|the player)|when the player|within \d|in under \d|\d+(\.\d+)?\s*(s|ms|seconds?|px|pixels?|tiles?|cells?)\b|jumps?|moves?|lands?|reaches|collects?|picks? up|higher|faster|slower|farther|further|double|dash(es)?|attacks?|hits?|score (goes|rises|increases)|counter (goes|rises)|respawns?|dies|spawns?)\b/i;
const SCREEN_WORDS = /\b(on screen|on-screen|shows?|showing|visible|appears?|displays?|reads?|colou?r(ed)?|red|blue|green|yellow|purple|orange|white|black|label|text|hud|banner|menu|title|button|icon|sprite|background|tile ?set|outline|sign|screenshot|frame|palette|pixel art)\b/i;

export type Classification = EvidenceType | "invisible" | "unknown";

/** What evidence a check maps to, by code. "invisible": nothing the reviewer could see; "unknown": ask the model. */
export function classify(a: string): Classification {
  const { evidence, text } = parseTagged(a);
  if (evidence) {
    // A tag does not make a log line visible: "visible: the log says jump" is still invisible.
    if (evidence === "test") return /\btest_\w+|\w+\.test\b|"[^"]+"|'[^']+'/.test(text) ? "test" : "invisible"; // a test must be named
    if (unseeableCriterion(text)) return "invisible";
    // A probe measures a node (audio included); the other tags must still name something a screenshot or demo shows.
    if (evidence === "probe") return "probe";
    return untagged(text) === "invisible" ? "invisible" : evidence;
  }
  return untagged(text);
}

function untagged(text: string): Classification {
  if (unseeableCriterion(text)) return "invisible";
  const seen = SCREEN_WORDS.test(text);
  const moved = DEMO_WORDS.test(text);
  // Audio is never in a screenshot: only a probe on the player node can show it.
  if (AUDIO.test(text) && !seen) return "invisible";
  if (SUBJECTIVE.test(text) && !seen && !moved) return "invisible";
  if (moved) return "demo";
  if (seen) return "visible";
  return "unknown";
}

/** Deterministic rewrite for audio checks: a probe on the audio node's playing flag. Null when code can't rewrite it. */
export function codeRewrite(a: string): string | null {
  const { text } = parseTagged(a);
  if (AUDIO.test(text) && !unseeableCriterion(text)) {
    const what = /\bmusic|song|soundtrack\b/i.test(text) ? "the music player" : "the sound's AudioStreamPlayer";
    return tagged("probe", `${what} node reports playing = true at the moment the check describes`);
  }
  return null;
}

export interface RewriteItem {
  taskId: string;
  task: string;
  criterion: string;
  why: "invisible" | "unknown";
}

export interface RewriteAnswer {
  taskId: string;
  criterion: string;
  /** "<type>: <check>", or null: no visible version exists. */
  rewritten: string | null;
}

/** Haiku's one rewrite pass (ClaudeProducerModel.rewriteChecks). */
export interface CheckRewriter {
  rewriteChecks(items: RewriteItem[]): Promise<RewriteAnswer[] | null>;
}

export interface LintIssue {
  taskId: string;
  criterion: string;
  action: "tagged" | "rewritten" | "rejected";
  to?: string;
  why: string;
}

export interface LintReport {
  issues: LintIssue[];
  /** Tasks taken out (no check left that maps to evidence, too many files or checks). */
  rejected: { taskId: string; why: string }[];
  /** Tasks past the sprint limit, left for the next sprint. */
  deferred: string[];
  /** Every check of every kept task now carries an evidence type. */
  ok: boolean;
}

/** A party task as the lint leaves it: acceptance in plain words, evidence[i] for acceptance[i]. */
export type LintedTask = PartyTask & { evidence: EvidenceType[] };

/**
 * Lints a party plan. Returns a new plan whose tasks each carry an evidence
 * type per check (task.evidence), with checks rewritten or dropped, oversized
 * tasks rejected, and the sprint cut to LIMITS.maxTasks.
 */
export async function lintPlan(plan: PartyPlan, rewriter?: CheckRewriter): Promise<{ plan: PartyPlan; report: LintReport }> {
  const issues: LintIssue[] = [];
  const rejected: LintReport["rejected"] = [];
  const work = plan.tasks.map((t) => ({ t, checks: t.acceptance.map((a) => ({ a, c: classify(a) })) }));

  // 1. One model pass for every check code can't map.
  const ask: RewriteItem[] = [];
  for (const { t, checks } of work) {
    for (const k of checks) if (k.c === "invisible" || k.c === "unknown") ask.push({ taskId: t.id, task: `${t.title}: ${t.task}`, criterion: k.a, why: k.c });
  }
  let answers: RewriteAnswer[] = [];
  if (ask.length && rewriter) {
    try {
      answers = (await rewriter.rewriteChecks(ask)) ?? [];
    } catch (e) {
      process.stderr.write(`[plan lint] rewrite failed, code rules only: ${(e as Error).message}\n`);
    }
  }
  const answerFor = (taskId: string, criterion: string) => answers.find((x) => x.taskId === taskId && x.criterion === criterion);

  const kept: LintedTask[] = [];
  for (const { t, checks } of work) {
    const acceptance: string[] = [];
    const evidence: EvidenceType[] = [];
    const add = (text: string, ev: EvidenceType) => {
      if (acceptance.some((x) => x.toLowerCase() === text.toLowerCase())) return;
      acceptance.push(text);
      evidence.push(ev);
    };
    for (const { a, c } of checks) {
      if (c !== "invisible" && c !== "unknown") {
        add(parseTagged(a).text, c);
        if (!parseTagged(a).evidence) issues.push({ taskId: t.id, criterion: a, action: "tagged", to: c, why: "mapped by its words" });
        continue;
      }
      const r = answerFor(t.id, a)?.rewritten ?? codeRewrite(a) ?? null;
      const rc = r ? classify(r) : "invisible";
      if (r && rc !== "invisible" && rc !== "unknown" && parseTagged(r).evidence) {
        add(parseTagged(r).text, rc);
        issues.push({ taskId: t.id, criterion: a, action: "rewritten", to: r, why: c === "invisible" ? "the reviewer could not see it" : "it named no evidence" });
      } else if (c === "unknown" && !rewriter) {
        // No model to ask: a plain observable sentence is judged on the screenshots.
        add(parseTagged(a).text, "visible");
        issues.push({ taskId: t.id, criterion: a, action: "tagged", to: "visible", why: "no model to ask; judged on the screenshots" });
      } else {
        issues.push({ taskId: t.id, criterion: a, action: "rejected", why: c === "invisible" ? "nothing the reviewer sees can show it" : "it maps to no evidence type" });
      }
    }
    const files = (t as PartyTask & { files?: string[] }).files ?? [];
    if (!acceptance.length) rejected.push({ taskId: t.id, why: "no acceptance check maps to evidence the reviewer sees" });
    else if (files.length > LIMITS.maxFiles) rejected.push({ taskId: t.id, why: `plans ${files.length} files; at most ${LIMITS.maxFiles} per task (split it)` });
    else if (acceptance.length > LIMITS.maxChecks) rejected.push({ taskId: t.id, why: `${acceptance.length} checks; one visible change needs at most ${LIMITS.maxChecks} (split it)` });
    else kept.push({ ...t, acceptance, evidence });
  }

  // 2. Rejected tasks go; their dependents depend on what they depended on.
  const gone = new Map(plan.tasks.filter((t) => rejected.some((r) => r.taskId === t.id)).map((t) => [t.id, t.dependsOn]));
  const expand = (ids: string[], seen = new Set<string>()): string[] =>
    ids.flatMap((d) => (gone.has(d) && !seen.has(d) ? (seen.add(d), expand(gone.get(d)!, seen)) : gone.has(d) ? [] : [d]));
  for (const t of kept) t.dependsOn = [...new Set(expand(t.dependsOn))];

  // 3. Sprint size: build order, so the first maxTasks are safe to keep (their dependencies come earlier).
  const deferred = kept.slice(LIMITS.maxTasks).map((t) => t.id);
  const tasks = kept.slice(0, LIMITS.maxTasks);
  const ok = tasks.every((t) => t.evidence.length === t.acceptance.length && t.acceptance.length > 0);
  return { plan: { ...plan, tasks }, report: { issues, rejected, deferred, ok } };
}

/**
 * The checks as the harness and reviewer get them: "<type>: <check>", so the
 * reviewer judges each check against the evidence it names (the
 * check-to-evidence mapping). Untagged or unmapped checks are tagged by code;
 * checks nothing could show are dropped while another check is left.
 */
export function harnessAcceptance(acceptance: string[], evidence?: (EvidenceType | undefined)[]): string[] {
  const out: string[] = [];
  const dropped: string[] = [];
  acceptance.forEach((a, i) => {
    const given = evidence?.[i];
    if (given) return void out.push(tagged(given, parseTagged(a).text));
    const c = classify(a);
    if (c === "invisible") {
      const r = codeRewrite(a);
      return void (r ? out.push(r) : dropped.push(a));
    }
    out.push(tagged(c === "unknown" ? "visible" : c, parseTagged(a).text));
  });
  // Never send a task with no checks: keep the caller's words if every one was unseeable.
  return out.length ? out : acceptance;
}

/** Numeric size and evidence examples for the Producer's prompt (item 8b). */
export const PRODUCER_RULES = [
  `Sprint size: ${LIMITS.minTasks} to ${LIMITS.maxTasks} tasks. Each task is ONE visible change (one new mechanic, one new screen, one look change), touches at most ${LIMITS.maxFiles} files (list them in files), and has 1 to ${LIMITS.maxChecks} checks.`,
  'Too big: "Add enemies, a health bar and a game-over screen" (3 changes, ~7 files). Right: "Add one patrolling enemy that walks between two points" (files: scenes/enemy.tscn, scripts/enemy.gd, scenes/level.tscn).',
  "Every acceptance check starts with its evidence type, then the check:",
  '- "demo: after pressing jump twice within 0.3 s the player rises at least 1.5x higher than one jump" (an input-demo expectation at a time)',
  '- "shot: the title screen shows the game name in large yellow letters" (a labelled screenshot)',
  '- "probe: the music player node is playing 2 s after the level starts" (a measured node property)',
  '- "visible: coins are drawn as round gold sprites" (any playtest screenshot)',
  '- "test: test_enemy_patrol passes" (only a test the task itself adds, by name)',
  'Never write a check no screenshot, demo or probe can show: not "music started", not "feels fun", not "the log says", not "no warnings in the console".',
  "mechanic: true when the task adds or changes how something moves or plays (it then needs an input demo); false for pure look, text or sound tasks.",
];
