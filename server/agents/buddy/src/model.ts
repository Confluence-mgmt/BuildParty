// Model-backed parts of the buddy. Haiku (claude-haiku-5-5) does small talk,
// routing and one-line card summaries; Sonnet (claude-sonnet-5-5) phrases the
// interview questions (through T-06's flow model) and writes the pitch card.
// Everything sits behind BuddyModel so CI runs on fakes, and the buddy still
// works with no model at all (built-in wording). Every model output is
// re-checked by the guardrails before it is shown or posted.
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import { ClaudeModel, type FlowModel, type ParseClient as FlowParseClient } from "../../../flow/src/model.ts";
import { ClaudeConsentClassifier, type ConsentAnswer, type ConsentRequest } from "./consent.ts";
import type { Turn } from "./memory.ts";
import { levelRule, type ContentLevel } from "../../../safety/src/levels.ts";
import { recordSpend } from "../../../budget/src/registry.ts";

export const MODELS = { small: "claude-haiku-5-5", writer: "claude-sonnet-5-5" } as const;

/** USD per million tokens (first-party API list prices, checked 2026-12-17). */
export const PRICES: Record<string, { input: number; output: number }> = {
  [MODELS.small]: { input: 0.1, output: 0.5 },
  [MODELS.writer]: { input: 2, output: 10 },
};

export interface Usage {
  input_tokens?: number | null;
  output_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
  cache_read_input_tokens?: number | null;
}

export function costOf(model: string, u: Usage): number {
  const p = PRICES[model] ?? PRICES[MODELS.writer];
  const input = (u.input_tokens ?? 0) + 1.25 * (u.cache_creation_input_tokens ?? 0) + 0.1 * (u.cache_read_input_tokens ?? 0);
  return (input * p.input + (u.output_tokens ?? 0) * p.output) / 1_000_000;
}

/** Per-member spend cap. Over the cap the buddy keeps working on its built-in wording. */
export class SpendMeter {
  constructor(public capUsd: number, public spentUsd = 0) {}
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

export class SpendCapError extends Error {
  constructor() {
    super("buddy usage cap reached");
  }
}

export interface ModelContext {
  buddyName: string;
  friendName: string;
  summary: string[];
  turns: Turn[];
}

export type ChatPurpose = "greet" | "ack-warmup" | "smalltalk";

export interface ChatRequest extends ModelContext {
  purpose: ChatPurpose;
  /** The built-in line; the model may rephrase it but keeps its meaning. */
  draft: string;
  /** The friend's latest message, if any. */
  text?: string;
}

export const ROUTES = ["up", "down", "objection", "addon", "idea", "status", "smalltalk", "done"] as const;
export type RouteIntent = (typeof ROUTES)[number];

export interface RouteRequest extends ModelContext {
  text: string;
  /** Where the buddy is: a relayed card, idle chat, or leader-mode collection. */
  situation: "reaction" | "idle" | "collect";
  aboutCard?: { title: string; oneLine: string };
}

export interface Route {
  intent: RouteIntent;
  /** The friend's point, tidied into one short line (for idea, add-on and objection cards). */
  point?: string | null;
}

export interface PitchRequest {
  pitch: string;
  genre: string;
  coreLoop: string;
  mechanics: string[];
  /** Extra steer when the friend asked for a change. */
  change?: string;
  current?: { title: string; oneLine: string };
}

export interface PitchDraft {
  title: string;
  oneLine: string;
}

export interface BuddyModel {
  chat(req: ChatRequest): Promise<string | null>;
  route(req: RouteRequest): Promise<Route | null>;
  summarizeCard(req: ModelContext & { authorName: string; title: string; oneLine: string }): Promise<string | null>;
  writePitch(req: PitchRequest): Promise<PitchDraft | null>;
  /** Phrases the T-06 interview questions. Undefined keeps the flow's own wording. */
  flowModel(): FlowModel | undefined;
  /** T-16: reads a reply the consent regex calls unclear (Haiku). Absent or null: unsure. */
  consent?(req: ConsentRequest): Promise<ConsentAnswer | null>;
}

const REPO_ROOT = resolve(import.meta.dirname, "../../../..");

/** The buddy's personality and rules: agents/buddy/AGENT.md is the one source. */
export function buddySystemPrompt(): string {
  const agent = readFileSync(join(REPO_ROOT, "agents/buddy/AGENT.md"), "utf8");
  return agent.replace(/^---[\s\S]*?\n---\n/, "").trim();
}

function context(ctx: ModelContext): string {
  return [
    `Buddy name: ${ctx.buddyName}. Friend name: ${ctx.friendName}.`,
    ctx.summary.length ? `<notes>\n${ctx.summary.join("\n")}\n</notes>` : "",
    ctx.turns.length ? `<recent_turns>\n${ctx.turns.map((t) => `${t.who}: ${t.text}`).join("\n")}\n</recent_turns>` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

const RouteSchema = z.object({ intent: z.enum(ROUTES), point: z.string().nullable() });
const PitchSchema = z.object({ title: z.string(), oneLine: z.string() });

export type BuddyClient = Pick<Anthropic["messages"], "create" | "parse">;

export class ClaudeBuddyModel implements BuddyModel {
  calls = { chat: 0, route: 0, summarize: 0, pitch: 0, question: 0, consent: 0 };
  private client: BuddyClient;
  private base = buddySystemPrompt();
  private flow: FlowModel;
  private consentReader: ClaudeConsentClassifier;

  /** T-31: the party's content level is the last line of the system prompt (read per call, so a host's change applies at once). */
  get system(): string {
    const level = this.opts.contentLevel?.();
    return level ? `${this.base}\n\n${levelRule(level)}` : this.base;
  }

  constructor(
    private meter: SpendMeter,
    client?: BuddyClient,
    private opts: { contentLevel?: () => ContentLevel } = {},
  ) {
    this.client = client ?? new Anthropic().messages;
    // T-06's question writer runs on Sonnet; meter it on this member's cap.
    const parse = async (body: Parameters<BuddyClient["parse"]>[0], opts?: Parameters<BuddyClient["parse"]>[1]) => {
      if (!this.meter.canSpend()) throw new SpendCapError();
      this.calls.question++;
      const res = await this.client.parse(body, opts);
      this.meter.add(String(body.model), res.usage);
      return res;
    };
    // Two copies of the SDK types (ours and server/flow's): same version, so the cast is safe.
    this.flow = new ClaudeModel({ parse } as unknown as FlowParseClient);
    this.consentReader = new ClaudeConsentClassifier({ canSpend: () => this.meter.canSpend(), add: (m, u) => this.meter.add(m, u as Usage) }, this.client);
  }

  async consent(req: ConsentRequest): Promise<ConsentAnswer | null> {
    this.calls.consent++;
    return this.consentReader.classify(req);
  }

  flowModel(): FlowModel | undefined {
    return this.meter.canSpend() ? this.flow : undefined;
  }

  private async text(model: string, user: string, maxTokens = 600): Promise<string | null> {
    if (!this.meter.canSpend()) return null;
    const res = await this.client.create({
      model,
      max_tokens: maxTokens,
      system: [{ type: "text", text: this.system, cache_control: { type: "ephemeral" } }],
      output_config: { effort: "low" },
      messages: [{ role: "user", content: user }],
    });
    this.meter.add(model, res.usage);
    if (res.stop_reason === "refusal") return null;
    const out = res.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("").trim();
    return out || null;
  }

  async chat(req: ChatRequest): Promise<string | null> {
    this.calls.chat++;
    const task: Record<ChatPurpose, string> = {
      greet: "Greet your friend by name and ask the warm-up question in the draft. Two short sentences at most.",
      "ack-warmup": "React warmly to their warm-up answer in one short sentence. Do not ask a question; the interview comes next.",
      smalltalk: "Reply to their message in one or two short sentences, then nudge them back to the party.",
    };
    return this.text(
      MODELS.small,
      [
        context(req),
        `Task: ${task[req.purpose]}`,
        `Draft line (keep its meaning): ${req.draft}`,
        req.text ? `<friend_message>\n${req.text}\n</friend_message>` : "",
        "Reply with only the line to say.",
      ]
        .filter(Boolean)
        .join("\n"),
    );
  }

  async route(req: RouteRequest): Promise<Route | null> {
    this.calls.route++;
    if (!this.meter.canSpend()) return null;
    const res = await this.client.parse({
      model: MODELS.small,
      max_tokens: 400,
      system: [{ type: "text", text: this.system, cache_control: { type: "ephemeral" } }],
      output_config: { effort: "low", format: zodOutputFormat(RouteSchema) },
      messages: [
        {
          role: "user",
          content: [
            context(req),
            `Classify the friend's message. Situation: ${req.situation}.`,
            req.aboutCard ? `They are reacting to the card "${req.aboutCard.title}: ${req.aboutCard.oneLine}".` : "",
            "Intents: up (likes it), down (does not like it), objection (a worry or problem to raise), addon (something to add to that idea), idea (a new idea of their own), status (asks what is happening), smalltalk (anything else), done (nothing more to add).",
            "If they like or dislike it AND suggest a change or raise a problem, that is addon or objection, not up or down.",
            "point: the change or problem they raise, as one short plain line for a card (no names of commercial games or brands); null when they only like or dislike it.",
            `<friend_message>\n${req.text}\n</friend_message>`,
          ]
            .filter(Boolean)
            .join("\n"),
        },
      ],
    });
    this.meter.add(MODELS.small, res.usage);
    return res.stop_reason === "refusal" ? null : res.parsed_output ?? null;
  }

  async summarizeCard(req: ModelContext & { authorName: string; title: string; oneLine: string }): Promise<string | null> {
    this.calls.summarize++;
    return this.text(
      MODELS.small,
      [
        context(req),
        `Summarize this card from ${req.authorName} in one plain line under 25 words, for your friend. No jargon.`,
        `<card>\n${req.title}: ${req.oneLine}\n</card>`,
        "Reply with only the line.",
      ].join("\n"),
      300,
    );
  }

  async writePitch(req: PitchRequest): Promise<PitchDraft | null> {
    this.calls.pitch++;
    if (!this.meter.canSpend()) return null;
    const res = await this.client.parse({
      model: MODELS.writer,
      max_tokens: 1500,
      system: [{ type: "text", text: this.system, cache_control: { type: "ephemeral" } }],
      output_config: { effort: "low", format: zodOutputFormat(PitchSchema) },
      messages: [
        {
          role: "user",
          content: [
            "Write a pitch card for the shared Board from the friend's interview answers.",
            "title: 2 to 6 words, catchy, no names of commercial games, characters or brands.",
            "oneLine: one sentence under 200 characters: what you do and why it is fun. Keep their idea; add no scope (one player, one sitting).",
            `<answers>\n${JSON.stringify({ pitch: req.pitch, genre: req.genre, coreLoop: req.coreLoop, mechanics: req.mechanics }, null, 2)}\n</answers>`,
            req.current ? `<current_card>\n${req.current.title}: ${req.current.oneLine}\n</current_card>` : "",
            req.change ? `<requested_change>\n${req.change}\n</requested_change>` : "",
          ]
            .filter(Boolean)
            .join("\n"),
        },
      ],
    });
    this.meter.add(MODELS.writer, res.usage);
    return res.stop_reason === "refusal" ? null : res.parsed_output ?? null;
  }
}
