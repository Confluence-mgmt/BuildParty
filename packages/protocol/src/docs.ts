/** Renders docs/protocol.md from the zod schemas (T-09). */
import { z } from "zod";
import { PROTOCOL_VERSION, SCHEMAS } from "./index.ts";

export function renderProtocolDoc(): string {
  const out: string[] = [
    "<!-- Generated from packages/protocol/src/index.ts by `npm run docs -w @buildparty/protocol`. Do not edit by hand: a test fails when this file is stale. -->",
    "",
    "# BuildParty protocol",
    "",
    `Protocol version: **${PROTOCOL_VERSION}**. Every message carries \`v: ${PROTOCOL_VERSION}\`.`,
    "The party server rejects other versions with a `notice` of level `error`.",
    "",
    "Records live on the shared Board (`BoardState`). Clients send `ClientMessage`s and",
    "receive `ServerMessage`s. Board actions are pure functions in `packages/board`.",
    "",
    "## Contents",
    "",
  ];
  for (const name of Object.keys(SCHEMAS)) out.push(`- [${name}](#${name.toLowerCase()})`);
  for (const [name, schema] of Object.entries(SCHEMAS)) {
    const json = z.toJSONSchema(schema as z.ZodType, { unrepresentable: "any" });
    delete (json as Record<string, unknown>).$schema;
    out.push("", `## ${name}`, "");
    const desc = (schema as z.ZodType).description;
    if (desc) out.push(desc, "");
    out.push("```json", JSON.stringify(json, null, 2), "```");
  }
  return out.join("\n") + "\n";
}
