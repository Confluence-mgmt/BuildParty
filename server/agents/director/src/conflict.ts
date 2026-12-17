// T-51: the Director's pick when two lanes disagree about the same lines.
// Opus (claude-opus-5-5) reads both versions and the one they both started
// from, says which one the game should keep and why in one plain line, and
// may write a merged version of the clashing files as a third option. Its
// pick only applies when nobody decides before the host's timeout, and it is
// announced and undoable then; the owners, the leader or the vote come first
// (server/mergequeue/src/director.ts). A merged version still goes through
// every gate, like any change. The rules are in agents/director/AGENT.md
// ("Lane disagreements").
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import type { ParseClient } from "../../../flow/src/model.ts";
import type { ConflictCase, FileMap } from "../../../mergequeue/src/types.ts";
import type { Recommendation, Recommender } from "../../../mergequeue/src/director.ts";
import { buildSystemPrompt, meteredClient, MODEL, SpendMeter } from "./model.ts";

/** Files longer than this are not sent; the Director then never offers a merged version. */
export const MAX_FILE_CHARS = 12_000;

export const RecommendationSchema = z.object({
  pick: z.enum(["change", "live", "merged"]),
  why: z.string().describe("One plain sentence for the friends, no jargon, at most 200 characters"),
  merged: z.array(z.object({ path: z.string(), text: z.string() })).nullable().describe("Only when pick is merged: the full new text of every clashing file"),
});

export const CONFLICT_TASK =
  "conflict. Two lanes changed the same lines of the game. Recommend which version the game should keep: " +
  "`change` (the new one waiting), `live` (what players have now) or `merged` (write a version that keeps the heart of both). " +
  "Prefer merged when both wants fit together; prefer the version that fixes a reported problem; otherwise keep live. " +
  "Your pick only applies if nobody decides in time, and one tap undoes it, so be fair, not clever. " +
  "Say why in one plain sentence that names what each friend wanted.";

const text = (b: Buffer | null) => (b === null ? "(file does not exist)" : b.toString("utf8"));

/** The user turn for one case. Friends' words and code are data, inside tags. */
export function conflictContent(c: ConflictCase): string {
  const files = c.files
    .map((f) =>
      [
        `<file path="${f.path}">`,
        `<before>\n${text(f.base)}\n</before>`,
        `<live task="${c.live.id}">\n${text(f.live)}\n</live>`,
        `<change task="${c.change.id}">\n${text(f.change)}\n</change>`,
        `</file>`,
      ].join("\n"),
    )
    .join("\n");
  return [
    `<live_task owner="${c.live.ownerId ?? "director"}">${c.live.title}</live_task>`,
    `<change_task owner="${c.change.ownerId ?? "director"}">${c.change.title}</change_task>`,
    files,
  ].join("\n");
}

export class ClaudeConflictRecommender implements Recommender {
  calls = 0;
  private client: ParseClient;
  private system = buildSystemPrompt();

  constructor(readonly meter = new SpendMeter(), client?: ParseClient) {
    this.client = meteredClient(client ?? new Anthropic().messages, meter);
  }

  async recommend(c: ConflictCase): Promise<Recommendation> {
    const tooBig = c.files.some((f) => [f.base, f.live, f.change].some((b) => b !== null && (b.length > MAX_FILE_CHARS || b.subarray(0, 8000).includes(0))));
    this.calls++;
    const res = await this.client.parse({
      model: MODEL,
      max_tokens: 16_000,
      system: [{ type: "text", text: this.system, cache_control: { type: "ephemeral" } }],
      output_config: { effort: "medium", format: zodOutputFormat(RecommendationSchema) },
      messages: [{ role: "user", content: `Task: ${CONFLICT_TASK}${tooBig ? " These files are too big to merge here: do not pick merged." : ""}\n\n${conflictContent(c)}` }],
    });
    const out = res.stop_reason === "refusal" ? null : (res.parsed_output as z.infer<typeof RecommendationSchema> | null);
    return checkRecommendation(c, out, tooBig);
  }
}

/** Guardrails on the model's answer: a merged version must cover exactly the clashing files. */
export function checkRecommendation(c: ConflictCase, out: z.infer<typeof RecommendationSchema> | null, noMerge = false): Recommendation {
  const fallback: Recommendation = { pick: "live", why: "players already have it and it passed the checks" };
  if (!out) return fallback;
  const why = out.why.replace(/\s+/g, " ").trim().slice(0, 200) || fallback.why;
  if (out.pick !== "merged") return { pick: out.pick, why };
  const paths = new Set(c.files.map((f) => f.path));
  const got = out.merged ?? [];
  if (noMerge || got.length !== paths.size || !got.every((m) => paths.has(m.path))) return fallback;
  const merged: FileMap = new Map(got.map((m) => [m.path, Buffer.from(m.text, "utf8")]));
  return { pick: "merged", why, merged };
}
