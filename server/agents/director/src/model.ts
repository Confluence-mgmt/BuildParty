// Model-backed parts of the Director: Opus (claude-opus-5-5) clusters and
// merges pitches, writes inspire pitches and folds the leader's accepted
// suggestions in; T-06's brief model (Opus too) polishes GameSoul.md. All of
// it sits behind DirectorModel so CI runs on fakes, and the Director still
// works with no model (src/merge.ts). Every model answer is re-checked by the
// guardrails (validatePlan, validatePitches, cardSafe) before it is posted.
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import { ClaudeModel, type FlowModel, type ParseClient } from "../../../flow/src/model.ts";
import type { MergePlan, PitchIn, PitchOut } from "./merge.ts";
import { recordSpend } from "../../../budget/src/registry.ts";

export const MODEL = "claude-opus-5-5" as const;

/** USD per million tokens (first-party API list price, checked 2026-12-17). */
export const PRICE = { input: 4, output: 20 };

export interface Usage {
  input_tokens?: number | null;
  output_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
  cache_read_input_tokens?: number | null;
}

export function costOf(u: Usage): number {
  const input = (u.input_tokens ?? 0) + 1.25 * (u.cache_creation_input_tokens ?? 0) + 0.1 * (u.cache_read_input_tokens ?? 0);
  return (input * PRICE.input + (u.output_tokens ?? 0) * PRICE.output) / 1_000_000;
}

/** Default Director spend cap per party, in USD [guess: a few Opus calls per ideate phase]. */
export const DEFAULT_CAP_USD = 1;

export class SpendMeter {
  constructor(public capUsd = DEFAULT_CAP_USD, public spentUsd = 0) {}
  canSpend(): boolean {
    return this.spentUsd < this.capUsd;
  }
  add(u: Usage | null | undefined): void {
    if (!u) return;
    const c = costOf(u);
    this.spentUsd += c;
    // T-32b: the party's budget meter (charged to the scope the call runs in).
    recordSpend(c);
  }
}

export class SpendCapError extends Error {
  constructor() {
    super("director spend cap reached");
  }
}

/** A parse client that refuses past the cap and meters every call (also used for T-06's brief model). */
export function meteredClient(inner: ParseClient, meter: SpendMeter): ParseClient {
  const parse = async (...args: Parameters<ParseClient["parse"]>) => {
    if (!meter.canSpend()) throw new SpendCapError();
    const res = await inner.parse(...args);
    meter.add(res.usage as Usage);
    return res;
  };
  return { parse } as unknown as ParseClient;
}

export interface MergeRequest {
  pitches: PitchIn[];
}

export interface InspireRequest {
  vibe: { id: string; label: string };
  /** Ideas friends already posted, to lean on. */
  ideas: PitchOut[];
}

export interface FoldInRequest {
  base: PitchIn;
  accepted: PitchIn[];
}

/** T-32b solo mode: the one friend's pitch, to answer with 2 counter-pitches as the "other friends". */
export interface CounterRequest {
  pitch: PitchIn;
}

export interface DirectorModel {
  /** Cluster pitches, one line per overlap or conflict, 2 or 3 merged cards. Null uses the built-in merge. */
  merge(req: MergeRequest): Promise<unknown | null>;
  /** Three pitches for the chosen vibe. Null uses the built-in pitches. */
  inspire(req: InspireRequest): Promise<unknown | null>;
  /** One merged card: the leader's pitch with the accepted suggestions. Null uses the built-in wording. */
  foldIn(req: FoldInRequest): Promise<unknown | null>;
  /** T-32b: two counter-pitches for a party of one. Optional; null (or absent) uses the built-in ones. */
  counter?(req: CounterRequest): Promise<unknown | null>;
  /** T-06's brief model for GameSoul.md, if any. */
  brief?: FlowModel;
}

const ROOT = resolve(import.meta.dirname, "../../../..");

/** agents/director/AGENT.md (without front matter) plus the borrowed skills it is based on. */
export function buildSystemPrompt(): string {
  const own = readFileSync(join(ROOT, "agents/director/AGENT.md"), "utf8").replace(/^---[\s\S]*?\n---\n/, "").trim();
  const skills = ["brainstorming", "brainstorm-game"].map((s) => {
    const text = readFileSync(join(ROOT, ".claude/skills", s, "SKILL.md"), "utf8");
    return `<borrowed_skill name="${s}">\n${text.replace(/^---[\s\S]*?\n---\n/, "").trim()}\n</borrowed_skill>`;
  });
  return [own, ...skills].join("\n\n");
}

const PlanSchema = z.object({
  notes: z.array(z.object({ kind: z.enum(["overlap", "conflict"]), text: z.string(), cardIds: z.array(z.string()) })),
  merged: z.array(z.object({ title: z.string(), oneLine: z.string(), parentIds: z.array(z.string()) })),
});
const PitchesSchema = z.object({ pitches: z.array(z.object({ title: z.string(), oneLine: z.string() })) });
const CardSchema = z.object({ title: z.string(), oneLine: z.string() });

const cards = (ps: PitchIn[]) => ps.map((p) => `<card id="${p.id}" author="${p.author}">${p.title}: ${p.oneLine}</card>`).join("\n");

export class ClaudeDirectorModel implements DirectorModel {
  calls = { merge: 0, inspire: 0, foldIn: 0, counter: 0 };
  brief: FlowModel;
  private client: ParseClient;
  private system = buildSystemPrompt();

  constructor(readonly meter = new SpendMeter(), client?: ParseClient) {
    this.client = meteredClient(client ?? new Anthropic().messages, meter);
    this.brief = new ClaudeModel(this.client);
  }

  private async ask<S extends z.ZodType>(schema: S, task: string, content: string): Promise<z.infer<S> | null> {
    const res = await this.client.parse({
      model: MODEL,
      max_tokens: 8000,
      system: [{ type: "text", text: this.system, cache_control: { type: "ephemeral" } }],
      output_config: { effort: "medium", format: zodOutputFormat(schema) },
      messages: [{ role: "user", content: `Task: ${task}\n\n${content}` }],
    });
    return res.stop_reason === "refusal" ? null : ((res.parsed_output as z.infer<S> | null) ?? null);
  }

  async merge(req: MergeRequest): Promise<unknown | null> {
    this.calls.merge++;
    return this.ask(
      PlanSchema,
      "merge. Cluster these pitches. Write one line per overlap or conflict (at most 4), naming who wants what and a way to have both. Then write 2 or 3 merged cards; parentIds are the ids of the cards each one merges (at least 2).",
      `<pitches>\n${cards(req.pitches)}\n</pitches>`,
    );
  }

  async inspire(req: InspireRequest): Promise<unknown | null> {
    this.calls.inspire++;
    const r = await this.ask(
      PitchesSchema,
      "inspire. Write 3 different, original, one-sitting game pitches in this vibe.",
      `<vibe>${req.vibe.label}</vibe>\n<friend_ideas>\n${req.ideas.map((i) => `${i.title}: ${i.oneLine}`).join("\n")}\n</friend_ideas>`,
    );
    return r?.pitches ?? null;
  }

  async counter(req: CounterRequest): Promise<unknown | null> {
    this.calls.counter++;
    const r = await this.ask(
      PitchesSchema,
      "counter. This friend is building solo, so play the other friends: write 2 counter-pitches that take their idea somewhere different (a twist on the goal, the setting or who you play), each original and one-sitting. Do not repeat their pitch.",
      `<pitch>\n${cards([req.pitch])}\n</pitch>`,
    );
    return r?.pitches ?? null;
  }

  async foldIn(req: FoldInRequest): Promise<unknown | null> {
    this.calls.foldIn++;
    return this.ask(
      CardSchema,
      "fold-in. Rewrite the leader's pitch as one card that includes every accepted suggestion. Keep the leader's idea as the base.",
      `<leader_pitch>\n${cards([req.base])}\n</leader_pitch>\n<accepted>\n${cards(req.accepted)}\n</accepted>`,
    );
  }
}
