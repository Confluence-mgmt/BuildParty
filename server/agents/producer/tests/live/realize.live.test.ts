// Live: real Sonnet (Art Director) and Opus (Producer) on one realize run with
// three friends. Skips without ANTHROPIC_API_KEY. Run with `make producer-live`.
// Budget: capped at $1 for the whole run (a run costs a few cents).
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import Anthropic from "@anthropic-ai/sdk";
import { findIp } from "../../../../flow/src/guard.ts";
import { ClaudeArtDirectorModel } from "../../src/art-director.ts";
import { SpendMeter } from "../../src/model.ts";
import { ClaudeProducerModel } from "../../src/producer.ts";
import { allVote, assertEnd, FRIENDS, newSession, TestLink } from "../helpers.ts";

const skip = process.env.ANTHROPIC_API_KEY ? false : "ANTHROPIC_API_KEY not set";

describe("live realize together", { skip }, () => {
  it("three style options, lanes from interests, an approved plan, under $1", { timeout: 600_000 }, async () => {
    const meter = new SpendMeter(1);
    const client = new Anthropic().messages;
    const art = new ClaudeArtDirectorModel(meter, client);
    const producer = new ClaudeProducerModel(meter, client);
    const link = new TestLink(FRIENDS);
    const { s, gameDir } = newSession(link, {
      artDirector: art,
      producer,
      interests: { m1: "I like drawing and colours", m2: "music and sound", m3: "designing levels" },
    });
    await s.start();
    await allVote(s, link, "ok");
    assert.equal(art.calls, 1);
    assert.equal(producer.calls, 1);
    assert.equal(s.styleOptions.length, 3);
    for (const o of s.styleOptions) assert.equal(findIp(`${o.label} ${o.look}`), null);
    await s.approve("m1");
    await s.approve("m2");
    const plan = assertEnd(link, s, gameDir);
    assert.ok(plan.lanes.some((l) => l.ownerId === "m2"), "the music fan owns a lane");
    console.log(readFileSync(join(gameDir, ".buildparty/style-bible.md"), "utf8"));
    console.log(JSON.stringify(plan.lanes), `spent $${meter.spentUsd.toFixed(3)}`);
    assert.ok(meter.spentUsd < 1);
  });
});
