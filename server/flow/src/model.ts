// Model-backed parts of the flow. Sonnet phrases each question and may
// personalise free-text defaults; Opus writes the final brief. Both sit behind
// FlowModel so CI runs on fakes (src/fake.ts) with no API key, and the flow
// still works with no model at all (deterministic questions and brief).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import type { AnswerValue, Phase, Question, StepId } from "./engine.ts";
import { FLOW_ROOT, REPO_ROOT } from "./paths.ts";
import { meterClient } from "../../budget/src/spend.ts";
import type { GameSoul, StyleBible } from "./types.ts";

export const MODELS = { question: "claude-sonnet-5-5", brief: "claude-opus-5-5" } as const;

export interface QuestionContext {
  step: StepId;
  phase: Phase;
  base: Question;
  answers: Partial<Record<StepId, AnswerValue>>;
}

export interface QuestionRefinement {
  text?: string | null;
  why?: string | null;
  /** Core loop step only. */
  recommended?: string | null;
  /** Mechanics step only: up to 3. */
  mechanics?: string[] | null;
}

export interface BriefDraft {
  gameSoul: GameSoul;
  styleBible: StyleBible;
  answers: Partial<Record<StepId, AnswerValue>>;
}

export interface BriefRewrite {
  gameSoul?: Partial<GameSoul>;
  style?: Partial<StyleBible>;
}

export interface FlowModel {
  /** Phrase this step's question for this player. Null keeps the engine's question. */
  refineQuestion(ctx: QuestionContext): Promise<QuestionRefinement | null>;
  /** Rewrite the draft brief. Null keeps the draft. Every field is re-checked by the guardrails. */
  writeBrief(draft: BriefDraft): Promise<BriefRewrite | null>;
}

/** The borrowed skills the prompts are built on (generated copies carry the attribution header). */
const SKILLS: Record<"question" | "brief", string[]> = {
  question: ["brainstorm-game", "brainstorming"],
  brief: ["brainstorm-game"],
};

export function buildSystemPrompt(role: "question" | "brief"): string {
  const own = readFileSync(join(FLOW_ROOT, "prompts", `${role}.md`), "utf8");
  const skills = SKILLS[role].map((s) => {
    const text = readFileSync(join(REPO_ROOT, ".claude/skills", s, "SKILL.md"), "utf8");
    return `<borrowed_skill name="${s}">\n${text.replace(/^---[\s\S]*?\n---\n/, "").trim()}\n</borrowed_skill>`;
  });
  return [own.trim(), ...skills].join("\n\n");
}

const RefineSchema = z.object({
  text: z.string(),
  why: z.string(),
  recommended: z.string().nullable(),
  mechanics: z.array(z.string()).nullable(),
});

const BriefSchema = z.object({
  name: z.string(),
  pitch: z.string(),
  coreLoop: z.string(),
  mechanics: z.array(z.string()),
  tone: z.string(),
  winCondition: z.string(),
  notThis: z.string(),
  palette: z.array(z.object({ hex: z.string(), role: z.string() })),
  shapes: z.array(z.string()),
  references: z.array(z.string()),
  do: z.array(z.string()),
  dont: z.array(z.string()),
});

export type ParseClient = Pick<Anthropic["messages"], "parse">;

export class ClaudeModel implements FlowModel {
  calls = { question: 0, brief: 0 };
  private client: ParseClient;
  private prompts = { question: buildSystemPrompt("question"), brief: buildSystemPrompt("brief") };
  /**
   * T-32c: every call's spend goes to the budget meter (the party's cost
   * scope, else the global bucket). A client passed in is assumed to be
   * metered by its owner (the Director's and buddy's capped clients) unless
   * `meter: true`; the default Anthropic client is always metered.
   */
  constructor(client?: ParseClient, opts: { meter?: boolean } = {}) {
    this.client = (opts.meter ?? !client) ? meterClient(client ?? new Anthropic().messages, "question flow") : client!;
  }

  async refineQuestion(ctx: QuestionContext): Promise<QuestionRefinement | null> {
    this.calls.question++;
    const res = await this.client.parse({
      model: MODELS.question,
      max_tokens: 1500,
      system: [{ type: "text", text: this.prompts.question, cache_control: { type: "ephemeral" } }],
      output_config: { effort: "low", format: zodOutputFormat(RefineSchema) },
      messages: [
        {
          role: "user",
          content: [
            `Step: ${ctx.step} (${ctx.phase})`,
            `Engine question: ${ctx.base.text}`,
            ctx.base.options ? `Options: ${ctx.base.options.map((o) => `${o.id} = ${o.label}`).join(" | ")}` : "Free text answer.",
            `Recommended default: ${ctx.base.recommendedLabel ?? ctx.base.recommended}`,
            `Why: ${ctx.base.why}`,
            `<player_answers>\n${JSON.stringify(ctx.answers, null, 2)}\n</player_answers>`,
          ].join("\n"),
        },
      ],
    });
    return res.stop_reason === "refusal" ? null : res.parsed_output ?? null;
  }

  async writeBrief(draft: BriefDraft): Promise<BriefRewrite | null> {
    this.calls.brief++;
    const res = await this.client.parse({
      model: MODELS.brief,
      max_tokens: 8000,
      system: this.prompts.brief,
      output_config: { effort: "medium", format: zodOutputFormat(BriefSchema) },
      messages: [
        {
          role: "user",
          content: `<draft>\n${JSON.stringify({ gameSoul: draft.gameSoul, styleBible: draft.styleBible }, null, 2)}\n</draft>`,
        },
      ],
    });
    const b = res.parsed_output;
    if (res.stop_reason === "refusal" || !b) return null;
    return {
      gameSoul: { name: b.name, pitch: b.pitch, coreLoop: b.coreLoop, mechanics: b.mechanics, tone: b.tone, winCondition: b.winCondition, notThis: b.notThis },
      style: { palette: b.palette, shapes: b.shapes, references: b.references, do: b.do, dont: b.dont },
    };
  }
}
