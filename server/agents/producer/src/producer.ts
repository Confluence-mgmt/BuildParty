// The Producer: splits the brief into 3 to 6 lanes, proposes an owner for each
// from what friends said they like, and writes the party plan (T-06's
// plan.json plus a laneId per task, the lanes and a revision number).
// Opus does the split when a model is set; its output is re-checked and the
// rule-based split (from T-06's own plan) takes over when it fails a check.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { Ajv2020 } from "ajv/dist/2020.js";
import { z } from "zod";
import { DIRECTOR } from "@buildparty/protocol";
import { findIp, oneLine } from "../../../flow/src/guard.ts";
import type { BuildPlan, GameSoul, PlanTask, StyleBible } from "../../../flow/src/types.ts";
import { MODELS, REPO_ROOT, SpendMeter, systemPrompt, type ParseClient } from "./model.ts";
import { classify, EVIDENCE_TYPES, LIMITS, lintPlan, PRODUCER_RULES, type CheckRewriter, type EvidenceType, type LintReport, type RewriteAnswer, type RewriteItem } from "./planlint.ts";

export const MIN_LANES = 3;
export const MAX_LANES = 6;

export interface PlanLane {
  id: string;
  name: string;
  /** What the lane covers, one line. */
  focus: string;
  /** Proposed owner: a member id, or "director". */
  ownerId: string;
}

export interface PartyTask extends PlanTask {
  laneId: string;
  /** T-47 plan lint: the evidence type of each acceptance check (evidence[i] for acceptance[i]). */
  evidence?: EvidenceType[];
  /** T-47: the files the Producer expects the task to touch (the lint caps them). */
  files?: string[];
}

/** T-06's plan.json plus lanes, a laneId per task and a revision number. */
export interface PartyPlan extends Omit<BuildPlan, "tasks"> {
  revision: number;
  lanes: PlanLane[];
  tasks: PartyTask[];
}

export interface MemberInterest {
  id: string;
  name: string;
  /** What they said they like doing ("I love drawing and music"); may be empty. */
  interest: string;
}

// ---------------------------------------------------------------- schema

let validator: ReturnType<Ajv2020["compile"]> | undefined;

/** The party plan schema: server/flow's plan.schema.json, extended (never copied). */
export function partyPlanSchema(): Record<string, any> {
  const s = JSON.parse(readFileSync(join(REPO_ROOT, "server/flow/schema/plan.schema.json"), "utf8"));
  s.$id = "https://buildparty.dev/schema/party-plan.schema.json";
  s.title = "PartyPlan";
  s.description = "T-06's BuildPlan plus lanes (T-14): every task names the lane that owns it.";
  s.required = [...s.required, "revision", "lanes"];
  s.properties.revision = { type: "integer", minimum: 1 };
  s.properties.lanes = {
    type: "array", minItems: MIN_LANES, maxItems: MAX_LANES,
    items: {
      type: "object", additionalProperties: false, required: ["id", "name", "focus", "ownerId"],
      properties: {
        id: { type: "string", pattern: "^[a-z][a-z0-9-]{1,30}$" },
        name: { type: "string", minLength: 2, maxLength: 60 },
        focus: { type: "string", minLength: 3, maxLength: 200 },
        ownerId: { type: "string", pattern: "^[A-Za-z0-9_-]{1,64}$" },
      },
    },
  };
  s.properties.tasks.items.required.push("laneId");
  s.properties.tasks.items.properties.laneId = { type: "string", pattern: "^[a-z][a-z0-9-]{1,30}$" };
  s.properties.tasks.items.properties.evidence = { type: "array", maxItems: 20, items: { enum: [...EVIDENCE_TYPES] } };
  s.properties.tasks.items.properties.files = { type: "array", maxItems: 12, items: { type: "string", minLength: 1, maxLength: 200 } };
  return s;
}

export function validatePlan(plan: unknown): string[] {
  validator ??= new Ajv2020({ allErrors: true, strict: true }).compile(partyPlanSchema());
  const errs: string[] = validator(plan) ? [] : (validator.errors ?? []).map((e) => `${e.instancePath || "/"} ${e.message}`);
  if (errs.length) return errs;
  const p = plan as PartyPlan;
  const lanes = new Set(p.lanes.map((l) => l.id));
  if (lanes.size !== p.lanes.length) errs.push("lane ids repeat");
  const seen = new Set<string>();
  for (const t of p.tasks) {
    if (!lanes.has(t.laneId)) errs.push(`${t.id} names missing lane ${t.laneId}`);
    for (const d of t.dependsOn) if (!seen.has(d)) errs.push(`${t.id} depends on ${d}, which is not an earlier task`);
    seen.add(t.id);
  }
  return errs;
}

// ---------------------------------------------------------------- rule-based split

/** Lanes the rules use, with words that show a friend would enjoy them. */
export const RULE_LANES: { id: string; name: string; focus: string; words: RegExp }[] = [
  { id: "player", name: "Player and controls", focus: "The hero, how it moves and how it feels to control", words: /control|player|hero|character|movement|move|feel|jump|platform/i },
  { id: "world", name: "World and goal", focus: "The level, the core loop and how you win", words: /level|world|map|puzzle|story|design|goal|layout|explore/i },
  { id: "mechanics", name: "Mechanics", focus: "The special rules that make the game different", words: /mechanic|combat|fight|enemy|enemies|system|gameplay|code|program|logic|weapon/i },
  { id: "art", name: "Art and UI", focus: "The look from the style bible, menus and the win screen art", words: /art|draw|paint|colou?r|pixel|visual|ui|menu|style|sketch/i },
  { id: "audio", name: "Audio", focus: "Music and sound effects in the voted mood", words: /music|sound|audio|sfx|song|compose|noise/i },
];

/**
 * T-38: lanes for a Roblox game. A Rojo project splits by gameplay rules
 * (pure modules and Game.luau), the place's layout, the client UI and saved
 * data, not by art and audio (there is no screenshot or sound check).
 */
export const ROBLOX_LANES: typeof RULE_LANES = [
  { id: "gameplay", name: "Gameplay", focus: "The rules in the game's modules: the core loop and the mechanics, each with a Lune spec", words: /\b(gameplay|mechanic|rule|combat|fight|code|program|logic|script|luau|system|player|control)/i },
  { id: "world", name: "World", focus: "The place's layout: parts, checkpoints, plots or arenas, each with a stable BPId", words: /\b(level|world|map|layout|build|obby|course|design|place|explore)/i },
  { id: "ui", name: "UI", focus: "The HUD, the goal and the win message in client UI modules", words: /\b(ui|hud|menu|screen|interface|art|draw|visual|colou?r|style)/i },
  { id: "data", name: "Data", focus: "Saving progress through Save.luau, data versions and migrations", words: /\b(data|save|saving|store|datastore|progress|stats|leaderboard|economy|currency)/i },
];

function robloxLaneOf(t: PlanTask): string {
  if (/^world/i.test(t.title)) return "world";
  if (/^(hud|ui|win)/i.test(t.title)) return "ui";
  if (/^save/i.test(t.title)) return "data";
  return "gameplay";
}

/** The lane rules for a plan's engine. */
export function laneRules(engine?: string): typeof RULE_LANES {
  return engine === "roblox" ? ROBLOX_LANES : RULE_LANES;
}

function ruleLaneOf(t: PlanTask): string {
  if (/^make the kit yours/i.test(t.title)) return "player";
  if (/^mechanic/i.test(t.title)) return "mechanics";
  if (/^art/i.test(t.title)) return "art";
  if (/^audio/i.test(t.title)) return "audio";
  return "world";
}

/** Lane drafts plus T-06's tasks, each placed in a lane. */
export function ruleSplit(flowPlan: BuildPlan): { lanes: Omit<PlanLane, "ownerId">[]; tasks: PartyTask[] } {
  const roblox = flowPlan.engine === "roblox";
  const tasks = flowPlan.tasks.map((t) => ({ ...t, acceptance: [...t.acceptance], dependsOn: [...t.dependsOn], laneId: roblox ? robloxLaneOf(t) : ruleLaneOf(t) }));
  const used = new Set(tasks.map((t) => t.laneId));
  const lanes = laneRules(flowPlan.engine).filter((l) => used.has(l.id)).map(({ id, name, focus }) => ({ id, name, focus }));
  return { lanes, tasks };
}

/**
 * Proposed owners: friends pick in turns (join order), each taking the lane
 * that best matches what they said they like; a friend with no match gets
 * nothing, and a lane nobody matches stays with the Director.
 */
export function proposeOwners(lanes: Omit<PlanLane, "ownerId">[], members: MemberInterest[], engine?: string): Record<string, string> {
  const owners: Record<string, string> = Object.fromEntries(lanes.map((l) => [l.id, DIRECTOR]));
  const score = (lane: Omit<PlanLane, "ownerId">, interest: string): number => {
    if (!interest.trim()) return 0;
    const rule = laneRules(engine).find((r) => r.id === lane.id);
    let s = rule && rule.words.test(interest) ? 2 : 0;
    const words = `${lane.name} ${lane.focus}`.toLowerCase().match(/[a-z]{4,}/g) ?? [];
    for (const w of new Set(words)) if (interest.toLowerCase().includes(w)) s++;
    return s;
  };
  let picked = true;
  while (picked) {
    picked = false;
    for (const m of members) {
      const free = lanes.filter((l) => owners[l.id] === DIRECTOR);
      const best = free
        .map((l) => ({ l, s: score(l, m.interest) }))
        .filter((x) => x.s > 0)
        .sort((a, b) => b.s - a.s)[0];
      if (best) {
        owners[best.l.id] = m.id;
        picked = true;
      }
    }
  }
  return owners;
}

// ---------------------------------------------------------------- model

export interface SplitRequest {
  soul: GameSoul;
  style: StyleBible;
  flowPlan: BuildPlan;
  members: MemberInterest[];
  /** For a revision: the plan the group rejected and why. */
  rejected?: { plan: PartyPlan; reason: string };
}

export interface SplitDraft {
  lanes: { id: string; name: string; focus: string; ownerId: string }[];
  /** In build order; dependsOn holds 1-based positions of earlier tasks. */
  tasks: { laneId: string; title: string; task: string; acceptance: string[]; dependsOn: number[]; mechanic?: boolean; files?: string[] }[];
}

export interface ProducerModel {
  split(req: SplitRequest): Promise<SplitDraft | null>;
  /** T-47 plan lint: one Haiku pass that rewrites checks no evidence could show. Optional (fakes and rules skip it). */
  rewriteChecks?(items: RewriteItem[]): Promise<RewriteAnswer[] | null>;
}

const Draft = z.object({
  lanes: z.array(z.object({ id: z.string(), name: z.string(), focus: z.string(), ownerId: z.string() })),
  tasks: z.array(
    z.object({
      laneId: z.string(), title: z.string(), task: z.string(), acceptance: z.array(z.string()), dependsOn: z.array(z.number().int()),
      mechanic: z.boolean(), files: z.array(z.string()),
    }),
  ),
});

const Rewrites = z.object({ items: z.array(z.object({ n: z.number().int(), rewritten: z.string().nullable() })) });


/** Opus splits (or revises) the plan in one structured call. */
export class ClaudeProducerModel implements ProducerModel {
  calls = 0;
  private system = systemPrompt("producer");
  constructor(private meter: SpendMeter, private client: ParseClient) {}

  async split(req: SplitRequest): Promise<SplitDraft | null> {
    if (!this.meter.canSpend()) return null;
    this.calls++;
    const s = req.soul;
    const res = await this.client.parse({
      model: MODELS.producer,
      max_tokens: 8000,
      system: [{ type: "text", text: this.system, cache_control: { type: "ephemeral" } }],
      output_config: { effort: "low", format: zodOutputFormat(Draft) },
      messages: [
        {
          role: "user",
          content: [
            `<game_soul>\nEngine: ${s.engine ?? "godot"}\nName: ${s.name}\nPitch: ${s.pitch}\nCore loop: ${s.coreLoop}\nMechanics: ${s.mechanics.join("; ")}\nKit: ${s.kit.label}\nCamera: ${s.camera}\nControls: ${s.controls}\nWin: ${s.winCondition}\nLook: ${req.style.look}\nAudio: ${s.audioMood}\nPlatforms: ${s.platforms.join(", ")}\n</game_soul>`,
            `<starter_plan>\n${req.flowPlan.tasks.map((t, i) => `${i + 1}. ${t.title}: ${t.task} | accept: ${t.acceptance.join(" / ")}`).join("\n")}\n</starter_plan>`,
            `<friends>\n${req.members.map((m) => `${m.id} (${m.name}): ${m.interest || "said nothing about what they like"}`).join("\n")}\n</friends>`,
            req.rejected
              ? `<rejected_plan reason="${oneLine(req.rejected.reason).replace(/"/g, "'")}">\n${req.rejected.plan.tasks.map((t) => `${t.laneId}: ${t.title}`).join("\n")}\n</rejected_plan>\nRevise the plan so it answers the group's reason. Keep lane ids that still fit.`
              : "",
            `Split the game into ${MIN_LANES} to ${MAX_LANES} lanes (lowercase ids like "player", "world") and ${LIMITS.minTasks} to ${LIMITS.maxTasks} tasks in build order. The first task makes the starter kit the group's game; every other task depends on it.`,
            `ownerId: the friend id whose interest fits the lane best, or "${DIRECTOR}" if nobody fits. A friend may own several lanes.`,
            "Each task: one change a worker can finish in one sitting. dependsOn: 1-based positions of earlier tasks.",
            'Task 2 is the starter plan\'s "Core loop" task (keep that title): the core loop playable end to end. The friends play the game as soon as the core loop is in, so keep tasks 1 and 2 small and put the biggest features last.',
            ...(s.engine === "roblox" ? ROBLOX_RULES : PRODUCER_RULES),
            "Never name a commercial game, character, studio or brand.",
          ]
            .filter(Boolean)
            .join("\n"),
        },
      ],
    });
    this.meter.add(MODELS.producer, res.usage);
    if (res.stop_reason === "refusal" || !res.parsed_output) return null;
    return res.parsed_output;
  }

  /** T-47 plan lint: Haiku rewrites each check into "<type>: <check>" a screenshot, demo or probe shows, or says null. */
  async rewriteChecks(items: RewriteItem[]): Promise<RewriteAnswer[] | null> {
    if (!items.length || !this.meter.canSpend()) return null;
    const res = await this.client.parse({
      model: MODELS.lint, // Haiku: one cheap call per plan, only for checks code could not map
      max_tokens: 2000,
      output_config: { format: zodOutputFormat(Rewrites) },
      messages: [
        {
          role: "user",
          content: [
            "A game-building task's acceptance checks are judged by a reviewer that sees ONLY screenshots, an input-demo replay (timed key presses plus node-state expectations) and measured node properties. Never logs, code, console output or sound.",
            "Rewrite each check below into ONE check of the form \"<type>: <check>\" with type demo, shot, probe, visible or test (test only for a named test). Keep its meaning; make it measurable (numbers, times, colours, positions). If no visible version exists (pure feelings), answer null.",
            ...PRODUCER_RULES.slice(2, 8),
            "<checks>",
            ...items.map((it, n) => `${n + 1}. task: ${oneLine(it.task).slice(0, 300)} | check: ${oneLine(it.criterion).slice(0, 300)}`),
            "</checks>",
            "Answer items with n (the check's number) and rewritten.",
          ].join("\n"),
        },
      ],
    });
    this.meter.add(MODELS.lint, res.usage);
    if (res.stop_reason === "refusal" || !res.parsed_output) return null;
    return res.parsed_output.items
      .filter((x) => x.n >= 1 && x.n <= items.length)
      .map((x) => ({ taskId: items[x.n - 1].taskId, criterion: items[x.n - 1].criterion, rewritten: x.rewritten ? oneLine(x.rewritten).slice(0, 500) : null }));
  }
}

/**
 * T-38: a Roblox game has no screenshots or input demos (no headless
 * Roblox): lanes are gameplay, world, ui and data, and every check is a
 * named Lune spec the build gate runs.
 */
export const ROBLOX_RULES = [
  `This is a Roblox game (a Rojo project with Luau). Use the lanes ${ROBLOX_LANES.map((l) => `"${l.id}" (${l.focus})`).join(", ")}.`,
  'Every acceptance check is "test: \"<Name>.spec.luau\" checks <what>": a Lune spec in tests/ the build gate runs. No screenshot, demo, probe or visible checks: Roblox has no headless playtest.',
  "Each task keeps its rules in a pure module or Game.luau with a spec (read KIT.md first), never only in a server script. mechanic is false for every task.",
];

// ---------------------------------------------------------------- the Producer

export interface PlanInput {
  game: string;
  soul: GameSoul;
  style: StyleBible;
  flowPlan: BuildPlan;
  members: MemberInterest[];
}

export class Producer {
  /** T-47: what the plan lint did to the last plan (logged; the tests read it). */
  lastLint?: LintReport;
  constructor(private model?: ProducerModel) {}

  /** T-47 plan lint (evidence contract, size limits). */
  private async lint(plan: PartyPlan): Promise<{ plan: PartyPlan; report: LintReport }> {
    const rewriter: CheckRewriter | undefined = this.model?.rewriteChecks ? { rewriteChecks: (i) => this.model!.rewriteChecks!(i) } : undefined;
    const r = await lintPlan(plan, rewriter);
    this.lastLint = r.report;
    const changed = r.report.issues.filter((i) => i.action !== "tagged");
    if (changed.length || r.report.rejected.length || r.report.deferred.length) {
      process.stderr.write(
        `[plan lint] ${changed.map((i) => `${i.taskId} ${i.action}: ${i.criterion}${i.to ? ` -> ${i.to}` : ""}`).join("; ")}` +
          `${r.report.rejected.length ? ` | rejected ${r.report.rejected.map((x) => `${x.taskId} (${x.why})`).join(", ")}` : ""}` +
          `${r.report.deferred.length ? ` | next sprint: ${r.report.deferred.join(", ")}` : ""}\n`,
      );
    }
    return r;
  }

  /** The first plan. */
  async plan(input: PlanInput): Promise<{ plan: PartyPlan; source: "model" | "rules" }> {
    return this.build(input, 1);
  }

  /** A new revision after the group rejected `prev` for `reason`. */
  async revise(input: PlanInput, prev: PartyPlan, reason: string): Promise<{ plan: PartyPlan; source: "model" | "rules" }> {
    const clean = findIp(reason) ? "" : oneLine(reason).slice(0, 280);
    const r = await this.build(input, prev.revision + 1, { plan: prev, reason: clean });
    if (r.source === "model") return r;
    // Rules: keep the lanes (and their current owners), put the group's note on the tasks it is about.
    const plan = ruleRevision(prev, clean);
    return { plan, source: "rules" };
  }

  private async build(input: PlanInput, revision: number, rejected?: { plan: PartyPlan; reason: string }) {
    if (this.model) {
      try {
        const d = await this.model.split({ ...input, rejected });
        const plan = d && fromDraft(input, d, revision);
        if (plan) {
          // A model plan whose tasks the lint had to reject or cut is not the plan the model meant: use the rules.
          const l = await this.lint(plan);
          if (!l.report.rejected.length && !l.report.deferred.length && l.plan.tasks.length >= LIMITS.minTasks && !validatePlan(l.plan).length) {
            return { plan: l.plan, source: "model" as const };
          }
          process.stderr.write(`[producer] the model's plan failed the plan lint, using the rule-based split\n`);
        }
      } catch (e) {
        process.stderr.write(`[producer] model failed, using the rule-based split: ${(e as Error).message}\n`);
      }
    }
    const { lanes, tasks } = ruleSplit(input.flowPlan);
    const owners = proposeOwners(lanes, input.members, input.flowPlan.engine);
    const raw: PartyPlan = { ...base(input), revision, lanes: lanes.map((l) => ({ ...l, ownerId: owners[l.id] })), tasks };
    const linted = await this.lint(raw);
    // A lane whose tasks the lint took out stays: its owner still directs it. If the lint left too
    // little for a valid plan, the rule plan goes ahead with code's tags (the gates still drop
    // what they can't see) rather than no plan at all.
    const plan = validatePlan(linted.plan).length ? lenient(raw) : linted.plan;
    const errs = validatePlan(plan);
    if (errs.length) throw new Error(`rule-based plan is invalid: ${errs.join("; ")}`);
    return { plan, source: "rules" as const };
  }
}

/** The rule plan with code's evidence tags and nothing taken out (the lint's last resort). */
function lenient(plan: PartyPlan): PartyPlan {
  process.stderr.write("[plan lint] the rule plan would be too small after the lint; keeping its tasks with code's tags\n");
  return {
    ...plan,
    tasks: plan.tasks.map((t) => ({ ...t, evidence: t.acceptance.map((a) => { const c = classify(a); return c === "invisible" || c === "unknown" ? "visible" : c; }) })),
  };
}

function base(input: PlanInput): Omit<BuildPlan, "tasks"> {
  const { tasks: _t, ...rest } = input.flowPlan;
  return { ...rest, game: input.game };
}

const CORE_LOOP = /core loop/i;

/**
 * T-96: the friends play once the first FIRST_PLAYABLE_TASKS (3) tasks are in, so the
 * plan's second task must be the core loop end to end (research/role-models.md: one core
 * action first). A live Producer plan in T-96's run 2 went kit, mechanic, mechanic and the
 * first version never came. A draft with no core loop in its first three tasks gets the
 * starter plan's own "Core loop" task as task 2 (dropping its last task at the size limit).
 */
export function withCoreLoop(d: SplitDraft, flowPlan: BuildPlan): SplitDraft {
  const loop = flowPlan.tasks?.find((t) => CORE_LOOP.test(t.title));
  // Over the limit stays over (fromDraft rejects it); a core loop anywhere in the first three counts.
  if (!loop || d.tasks.length < 1 || d.tasks.length > LIMITS.maxTasks || d.tasks.slice(0, 3).some((t) => CORE_LOOP.test(t.title))) return d;
  const lane = d.tasks[1]?.laneId ?? d.tasks[0]!.laneId;
  const moved = d.tasks.slice(1, d.tasks.length === LIMITS.maxTasks ? LIMITS.maxTasks - 1 : undefined).map((t) => ({ ...t, dependsOn: t.dependsOn.map((n) => (n >= 2 ? n + 1 : n)) }));
  const core = { laneId: lane, title: loop.title, task: loop.task, acceptance: [...loop.acceptance], dependsOn: [1], mechanic: loop.mechanic ?? true };
  return { ...d, tasks: [d.tasks[0]!, core, ...moved] };
}

/** A model draft as a checked plan, or null when any rule fails. */
export function fromDraft(input: PlanInput, raw: SplitDraft, revision: number): PartyPlan | null {
  const d = withCoreLoop(raw, input.flowPlan);
  if (d.lanes.length < MIN_LANES || d.lanes.length > MAX_LANES || d.tasks.length < LIMITS.minTasks || d.tasks.length > LIMITS.maxTasks) return null;
  const ids = new Set(input.members.map((m) => m.id));
  const lanes: PlanLane[] = d.lanes.map((l) => ({
    id: l.id.toLowerCase(),
    name: oneLine(l.name),
    focus: oneLine(l.focus),
    ownerId: ids.has(l.ownerId) ? l.ownerId : DIRECTOR,
  }));
  const tasks: PartyTask[] = d.tasks.map((t, i) => ({
    id: `P-${String(i + 1).padStart(2, "0")}`,
    laneId: t.laneId.toLowerCase(),
    title: oneLine(t.title).slice(0, 80),
    task: oneLine(t.task).slice(0, 600),
    acceptance: t.acceptance.map(oneLine),
    dependsOn: t.dependsOn.filter((n) => n >= 1 && n <= i).map((n) => `P-${String(n).padStart(2, "0")}`),
    // T-47: the model's mechanic flag reaches the gates (PR 70's party gap); files feed the size lint.
    ...(typeof t.mechanic === "boolean" ? { mechanic: t.mechanic } : {}),
    ...(t.files?.length ? { files: t.files.map((f) => oneLine(f).slice(0, 200)).slice(0, 12) } : {}),
  }));
  const text = [...lanes.flatMap((l) => [l.name, l.focus]), ...tasks.flatMap((t) => [t.title, t.task, ...t.acceptance])];
  if (text.some((x) => findIp(x))) return null;
  const plan: PartyPlan = { ...base(input), revision, lanes, tasks };
  return validatePlan(plan).length ? null : plan;
}

/** Rule revision: same lanes and tasks, the group's note added to the tasks it names (all tasks if none). */
export function ruleRevision(prev: PartyPlan, reason: string): PartyPlan {
  const plan: PartyPlan = structuredClone(prev);
  plan.revision = prev.revision + 1;
  if (!reason) return plan;
  const r = reason.toLowerCase();
  const hit = new Set(
    plan.lanes
      .filter((l) => {
        const rule = laneRules(prev.engine).find((x) => x.id === l.id);
        return (rule && rule.words.test(reason)) || r.includes(l.name.toLowerCase()) || r.includes(l.id);
      })
      .map((l) => l.id),
  );
  for (const t of plan.tasks) {
    if (hit.size && !hit.has(t.laneId)) continue;
    const note = ` Group note: ${reason}`;
    t.task = (t.task + note).slice(0, 600);
  }
  return plan;
}
