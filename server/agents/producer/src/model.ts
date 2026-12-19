// Shared model plumbing: prices, a spend meter per party, the system prompts.
// The Art Director runs on Sonnet, the Producer on Opus. Both sit behind
// interfaces (ArtDirectorModel, ProducerModel) so CI runs on fakes, and every
// path works with no model at all (built-in options, rule-based lanes).
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { recordSpend } from "../../../budget/src/registry.ts";

export const MODELS = { artDirector: "claude-sonnet-5-5", producer: "claude-opus-5-5", lint: "claude-haiku-5-5" } as const;

/** USD per million tokens (first-party API list prices, checked 2026-12-17). */
export const PRICES: Record<string, { input: number; output: number }> = {
  [MODELS.artDirector]: { input: 2, output: 10 },
  [MODELS.producer]: { input: 4, output: 20 },
  [MODELS.lint]: { input: 0.1, output: 0.5 },
};

export interface Usage {
  input_tokens?: number | null;
  output_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
  cache_read_input_tokens?: number | null;
}

export function costOf(model: string, u: Usage): number {
  const p = PRICES[model] ?? PRICES[MODELS.producer];
  const input = (u.input_tokens ?? 0) + 1.25 * (u.cache_creation_input_tokens ?? 0) + 0.1 * (u.cache_read_input_tokens ?? 0);
  return (input * p.input + (u.output_tokens ?? 0) * p.output) / 1_000_000;
}

/** Spend cap for one party's realize step. Past the cap, the built-in path takes over. */
export class SpendMeter {
  constructor(public capUsd = 1, public spentUsd = 0) {}
  canSpend(): boolean {
    return this.spentUsd < this.capUsd;
  }
  add(model: string, usage: Usage | undefined | null): void {
    if (!usage) return;
    const c = costOf(model, usage);
    this.spentUsd += c;
    // T-32b: the party's budget meter (charged to the scope the call runs in).
    recordSpend(c);
  }
}

export type ParseClient = Pick<Anthropic["messages"], "parse">;

export const REPO_ROOT = resolve(import.meta.dirname, "../../../..");

function body(path: string): string {
  return readFileSync(join(REPO_ROOT, path), "utf8").replace(/^---[\s\S]*?\n---\n/, "").trim();
}

/** agents/<role>/AGENT.md (plus the vendored skill for the Art Director) is the one source of each prompt. */
export function systemPrompt(role: "producer" | "art-director"): string {
  const agent = body(`agents/${role}/AGENT.md`);
  if (role === "producer") return agent;
  return `${agent}\n\n<art_direction_skill>\n${body(".claude/skills/art-direction/SKILL.md")}\n</art_direction_skill>`;
}

/** A real Claude client for the Art Director and Producer (needs ANTHROPIC_API_KEY). */
export function claudeClient(): ParseClient {
  return new Anthropic().messages;
}
