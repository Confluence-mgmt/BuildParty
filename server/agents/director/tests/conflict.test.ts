// T-51: the Director's conflict prompt (mocked model, $0).
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ParseClient } from "../../../flow/src/model.ts";
import type { ConflictCase } from "../../../mergequeue/src/types.ts";
import { ClaudeConflictRecommender, checkRecommendation, CONFLICT_TASK, SpendMeter } from "../src/index.ts";

const kase = (live = "const SPEED := 260\n", change = "const SPEED := 150\n"): ConflictCase => ({
  change: { id: "ben-slower", laneId: "enemies", ownerId: "ben", title: "Slower hero" },
  live: { id: "ana-faster", laneId: "movement", ownerId: "ana", title: "Faster hero" },
  files: [{ path: "scripts/player.gd", base: Buffer.from("const SPEED := 200\n"), live: Buffer.from(live), change: Buffer.from(change) }],
});

function fake(output: unknown) {
  const calls: any[] = [];
  const client = { parse: async (p: any) => (calls.push(p), { stop_reason: "end_turn", parsed_output: output, usage: { input_tokens: 3000, output_tokens: 300 } }) } as unknown as ParseClient;
  return { client, calls };
}

describe("Director conflict pick", () => {
  it("asks Opus with the Director's rules, both versions and their common base as data, and meters it", async () => {
    const { client, calls } = fake({ pick: "merged", why: "Ana wanted speed, Ben wanted control: a middle speed keeps both.", merged: [{ path: "scripts/player.gd", text: "const SPEED := 205\n" }] });
    const meter = new SpendMeter(1);
    const r = await new ClaudeConflictRecommender(meter, client).recommend(kase());
    assert.equal(calls[0].model, "claude-opus-5-5");
    assert.match(calls[0].system[0].text, /## Lane disagreements/);
    const user = calls[0].messages[0].content as string;
    assert.ok(user.startsWith(`Task: ${CONFLICT_TASK}`));
    assert.match(user, /<before>\nconst SPEED := 200/);
    assert.match(user, /<live task="ana-faster">\nconst SPEED := 260/);
    assert.match(user, /<change task="ben-slower">\nconst SPEED := 150/);
    assert.equal(r.pick, "merged");
    assert.equal(r.merged!.get("scripts/player.gd")!.toString(), "const SPEED := 205\n");
    assert.ok(meter.spentUsd > 0);
  });

  it("a merged answer that misses a file, or files too big to merge, falls back to keeping live", async () => {
    assert.deepEqual(checkRecommendation(kase(), { pick: "merged", why: "x", merged: [{ path: "other.gd", text: "" }] }).pick, "live");
    assert.equal(checkRecommendation(kase(), null).pick, "live");
    const big = "x".repeat(20_000);
    const { client, calls } = fake({ pick: "merged", why: "both", merged: [{ path: "scripts/player.gd", text: "y" }] });
    const r = await new ClaudeConflictRecommender(new SpendMeter(1), client).recommend(kase(big, big + "z"));
    assert.equal(r.pick, "live");
    assert.match(calls[0].messages[0].content, /do not pick merged/);
  });

  it("keeps the why to one plain sentence", () => {
    const r = checkRecommendation(kase(), { pick: "change", why: "  Ben's   fix\n is for a call-out. ".repeat(30), merged: null });
    assert.equal(r.pick, "change");
    assert.ok(r.why.length <= 200 && !r.why.includes("\n"));
  });
});
