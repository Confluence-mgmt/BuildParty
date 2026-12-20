// The live persona model and judge (paid; never used by `ci`).
//
// Persona: Claude Sonnet 5.5 sees the screenshot, the numbered list of visible
// controls and the accessibility tree, plus a short memory of its last steps
// (UXAgent's memory stream, trimmed), and answers with one `act` tool call.
// The system prompt (persona + rules) is cached, so each step pays mostly for
// one screenshot. Judge: Claude Haiku 5.5 re-rates the code-made findings on
// Nielsen's severity scale and re-words titles and fixes; "unknown" keeps the
// code's answer (Anthropic eval guidance: give the grader a way out).
import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import type { PersonaModel, Turn } from "./model.ts";
import { Decision, type Finding, type Transcript, type Usage } from "./schema.ts";

export const PERSONA_MODEL = "claude-sonnet-5-5";
export const JUDGE_MODEL = "claude-haiku-5-5";

/** List prices per million tokens: input, output, cache read, cache write. */
const PRICES: Record<string, [number, number, number, number]> = {
  "claude-sonnet-5-5": [2, 10, 0.1, 2.5],
  "claude-haiku-5-5": [0.1, 0.5, 0.01, 0.125],
  "claude-opus-5-5": [4, 20, 0.2, 5],
  // Server-side fallbacks may answer from another model; price by res.model.
  "claude-sonnet-5": [2, 10, 0.2, 2.5],
  "claude-opus-5": [5, 25, 0.5, 6.25],
};

export function costOf(model: string, u: Partial<Usage>): number {
  const [i, o, cr, cw] = PRICES[model] ?? [4, 20, 0.2, 5];
  return ((u.input_tokens ?? 0) * i + (u.output_tokens ?? 0) * o + (u.cache_read_input_tokens ?? 0) * cr + (u.cache_creation_input_tokens ?? 0) * cw) / 1e6;
}

function usageOf(model: string, u: Anthropic.Usage | Anthropic.Beta.BetaUsage): Usage {
  const out = {
    input_tokens: u.input_tokens ?? 0,
    output_tokens: u.output_tokens ?? 0,
    cache_read_input_tokens: u.cache_read_input_tokens ?? 0,
    cache_creation_input_tokens: u.cache_creation_input_tokens ?? 0,
    cost_usd: 0,
  };
  out.cost_usd = costOf(model, out);
  return out;
}

export const RULES = `You are playtesting a web product as the person described below. Stay in character: act, read and type exactly the way that person would, with their patience, their device and their words.

How this works:
- Each turn you get a screenshot of your screen, a numbered list of the controls you can see right now, the page's accessibility tree, and your recent steps.
- You can only use what is on screen. Refer to controls by their number from the current list. Never guess hidden controls, URLs or shortcuts the screen doesn't show.
- Call the act tool exactly once per turn with your thought, any notes, and one action.
- "share" sends text to your friends' group chat outside the app (like a text message). Only share links or codes you can see on screen or just copied.
- "open_link" opens a link a friend sent you in the group chat.
- "speak" holds a push-to-talk button and says the words out loud.
- "wait" if the app says it is working and you'd wait. Stop waiting when this person would lose patience.
- "done" when you got what you came for (success) or when this person would give up (gave_up). Give your fun and clarity scores (1 to 5) with done.

Notes are what a usability researcher wants from a think-aloud session. Add one when it happens, in your own voice:
- confusion: you don't understand what a screen wants or what just happened.
- dead_end: you can't find any way forward.
- slow_wait: you've been waiting with no sign anything is happening.
- missing: you expected something that isn't there.
- delight: something made you smile or felt easy.
- content_violation: anything on screen that isn't OK for the party's content level.
- error: an error message or something visibly broken.
Don't invent problems to have something to say, and don't hold back real ones to be polite. Your thought is shown to the team as your quote.`;

const ActInput = z.object({
  thought: z.string(),
  notes: z.array(z.object({ kind: z.string(), text: z.string() })).default([]),
  action: z.record(z.string(), z.unknown()),
  scores: z.object({ fun: z.number(), clarity: z.number() }).optional(),
});

const ACT_TOOL: Anthropic.Tool = {
  name: "act",
  description: "Do one thing on screen, and say what you think and notice.",
  input_schema: {
    type: "object",
    additionalProperties: false,
    required: ["thought", "notes", "action"],
    properties: {
      thought: { type: "string", description: "What you think right now, in your own words (one or two sentences)." },
      notes: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["kind", "text"],
          properties: {
            kind: { type: "string", enum: ["confusion", "dead_end", "slow_wait", "missing", "delight", "content_violation", "error"] },
            text: { type: "string" },
          },
        },
      },
      action: {
        type: "object",
        additionalProperties: false,
        required: ["type"],
        properties: {
          type: { type: "string", enum: ["click", "type", "speak", "press", "scroll", "back", "wait", "share", "open_link", "done"] },
          ref: { type: "integer", description: "Number of the control from the current list (click, type, speak)." },
          text: { type: "string", description: "Text to type, say or share." },
          submit: { type: "boolean", description: "Press Enter after typing." },
          key: { type: "string", description: "Key to press, e.g. ArrowRight or Space (for the game view)." },
          direction: { type: "string", enum: ["up", "down"] },
          seconds: { type: "integer", description: "1 to 60" },
          url: { type: "string", description: "A link from the group chat (open_link)." },
          outcome: { type: "string", enum: ["success", "gave_up"] },
        },
      },
      scores: {
        type: "object",
        additionalProperties: false,
        required: ["fun", "clarity"],
        properties: { fun: { type: "integer", description: "1 to 5" }, clarity: { type: "integer", description: "1 to 5" } },
      },
    },
  },
  strict: true,
};

export function personaSystem(turn: Pick<Turn, "persona" | "actor" | "contentLevel">): string {
  const p = turn.persona;
  return [
    RULES,
    "",
    `# Who you are: ${p.name}`,
    `Goal: ${p.goal}`,
    `Patience: ${p.patience}. Tech comfort: ${p.tech_comfort}. Device: ${turn.actor.device}. You give up after about ${p.give_up_after_s} s without visible progress.`,
    `How you talk to your AI buddy: ${p.talks_like}`,
    `Success for you: ${p.success}`,
    `Your name if anyone asks: ${turn.actor.name}. The party's content level: ${turn.contentLevel}.`,
    turn.actor.brief ? `Today: ${turn.actor.brief}` : "",
    "",
    p.prompt,
  ].join("\n");
}

export function turnText(t: Turn): string {
  return [
    `Step ${t.step} (${t.stepsLeft} left). Page: ${t.title || "(no title)"} ${t.url}`,
    t.unchangedFor >= 5 ? `The screen has looked the same for ${Math.round(t.unchangedFor)} s.` : "",
    t.lastError ? `Your last action didn't work: ${t.lastError}` : "",
    t.chat.length ? `Group chat (outside the app):\n${t.chat.map((m) => `${m.from}: ${m.text}`).join("\n")}` : "",
    `Your recent steps:\n${t.history.join("\n") || "(none yet)"}`,
    `Controls you can see now:\n${t.elementsText}${t.moreBelow ? "\n(the page continues below)" : ""}`,
    `Accessibility tree:\n${t.aria}`,
  ]
    .filter(Boolean)
    .join("\n\n");
}

export class ClaudePersona implements PersonaModel {
  readonly name = PERSONA_MODEL;
  constructor(private readonly client = new Anthropic(), private readonly model = PERSONA_MODEL) {}

  async next(turn: Turn) {
    const res = await this.client.beta.messages.create({
      model: this.model,
      max_tokens: 2000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "low" },
      system: [{ type: "text", text: personaSystem(turn), cache_control: { type: "ephemeral" } }],
      tools: [ACT_TOOL],
      tool_choice: { type: "auto" },
      messages: [
        {
          role: "user",
          content: [
            { type: "image", source: { type: "base64", media_type: "image/jpeg", data: turn.screenshot.toString("base64") } },
            { type: "text", text: `${turnText(turn)}\n\nCall the act tool once.` },
          ],
        },
      ],
    });
    const usage = usageOf(res.model ?? this.model, res.usage);
    const call = res.content.find((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use" && b.name === "act");
    if (res.stop_reason === "refusal" || !call) {
      return {
        usage,
        decision: Decision.parse({ thought: "(the model gave no action this turn)", action: { type: "wait", seconds: 2 } }),
      };
    }
    const input = ActInput.safeParse(call.input);
    if (!input.success) {
      return {
        usage,
        decision: Decision.parse({ thought: "(the model's action did not fit the tool; waiting)", action: { type: "wait", seconds: 2 } }),
      };
    }
    const raw = input.data;
    const clamp = (n: number) => Math.min(5, Math.max(1, Math.round(n)));
    const parsed = Decision.safeParse({
      ...raw,
      notes: raw.notes.slice(0, 5),
      scores: raw.scores ? { fun: clamp(raw.scores.fun), clarity: clamp(raw.scores.clarity) } : undefined,
      action: Object.fromEntries(Object.entries(raw.action).filter(([, v]) => v !== null)),
    });
    if (!parsed.success) {
      return { usage, decision: Decision.parse({ thought: raw.thought, notes: [], action: { type: "wait", seconds: 2 } }) };
    }
    return { usage, decision: parsed.data };
  }
}

const Rejudged = z.strictObject({
  findings: z.array(
    z.strictObject({
      id: z.string(),
      severity: z.enum(["high", "medium", "low", "unknown"]),
      title: z.string(),
      fix: z.string(),
    }),
  ),
});

/** Nielsen severity: 4 catastrophe, 3 major, 2 minor, 1 cosmetic; mapped to high / medium / low. */
export const JUDGE_RUBRIC = `You review usability findings from simulated playtest personas. For each finding, rate severity from frequency, impact and persistence (Nielsen): 4 catastrophe or 3 major problem = "high" (blocks or badly hurts the task), 2 minor = "medium", 1 cosmetic = "low". Content-level breaks are always "high". If the evidence is not enough to judge, answer "unknown". Rewrite the title as one plain sentence a product person understands, and the fix as one concrete change. Don't add findings.`;

export class ClaudeJudge {
  constructor(private readonly client = new Anthropic(), private readonly model = JUDGE_MODEL) {}

  async refine(t: Transcript, findings: Finding[]): Promise<{ findings: Finding[]; usage: Usage }> {
    if (!findings.length) return { findings, usage: usageOf(this.model, { input_tokens: 0, output_tokens: 0 } as Anthropic.Usage) };
    const evidence = findings.map((f) => ({ id: f.id, kind: f.kind, severity: f.severity, title: f.title, quote: f.quote, repro: f.repro, count: f.count, persona: f.persona }));
    const outcomes = t.actors.map((a) => `${a.as} (${a.persona}): ${a.outcome}`).join("; ");
    const res = await this.client.messages.create({
      model: this.model,
      max_tokens: 4000,
      system: JUDGE_RUBRIC,
      output_config: { format: { type: "json_schema", schema: (({ $schema: _drop, ...rest }) => rest)(z.toJSONSchema(Rejudged) as Record<string, unknown>) } },
      messages: [{ role: "user", content: `Scenario: ${t.title}. Outcomes: ${outcomes}.\nFindings:\n${JSON.stringify(evidence, null, 1)}` }],
    });
    const usage = usageOf(res.model ?? this.model, res.usage);
    const text = res.content.find((b): b is Anthropic.TextBlock => b.type === "text")?.text ?? "";
    const parsed = Rejudged.safeParse((() => { try { return JSON.parse(text); } catch { return null; } })());
    if (!parsed.success) return { findings, usage };
    const byId = new Map(parsed.data.findings.map((f) => [f.id, f]));
    return {
      usage,
      findings: findings.map((f) => {
        const r = byId.get(f.id);
        if (!r) return f;
        const severity = f.kind === "content_violation" || r.severity === "unknown" ? f.severity : r.severity;
        return { ...f, severity, title: r.title || f.title, fix: r.fix || f.fix };
      }),
    };
  }
}
