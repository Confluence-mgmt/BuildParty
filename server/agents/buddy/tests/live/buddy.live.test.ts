// Live: real Haiku and Sonnet. Two friends: one pitches (Sonnet writes the
// questions and the card), the other reacts with a worry (Haiku routes it).
// Skips without ANTHROPIC_API_KEY. Run with `make buddy-live`. Budget: under $1
// in total (each member is capped at $0.40; a run costs a few cents).
import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { findIp } from "../../../../flow/src/guard.ts";
import { ClaudeConsentClassifier, decideConsent } from "../../src/consent.ts";
import { ClaudeBuddyModel, SpendMeter } from "../../src/model.ts";
import { TestParty } from "../helpers.ts";

const skip = process.env.ANTHROPIC_API_KEY ? false : "ANTHROPIC_API_KEY not set";

describe("live buddy", { skip }, () => {
  it("interviews, asks before posting, relays, and stays under $1", { timeout: 600_000 }, async () => {
    const models = new Map<string, ClaudeBuddyModel>();
    const p = new TestParty(
      [
        { id: "m1", name: "Mike" },
        { id: "m2", name: "Ana" },
      ],
      { capUsd: 0.4, modelFor: (id, meter) => (models.set(id, new ClaudeBuddyModel(meter)), models.get(id)) },
    );
    await p.join("m1");
    await p.join("m2");
    await p.chat("m2", "a little racing game", "I don't know");
    await p.chat("m1", "A farming game, so calm", "A cozy game where you grow glowing mushrooms to light up a dark cave", "ok", "ok", "ok");
    assert.match(p.last("m1"), /May I post this to the Board\?/);
    assert.equal(p.posts().length, 0, "nothing posted before a yes");
    await p.chat("m1", "yes");
    assert.equal(p.posts("m1").length, 1);
    const [card] = p.cardsBy("m1");
    assert.equal(findIp(`${card.title} ${card.oneLine}`), null);

    // Ana finishes with defaults, posts, then reacts to Mike's card with a worry.
    await p.chat("m2", "ok", "ok", "ok", "ok", "yes");
    assert.ok(p.linesFor("m2").some((l) => l.includes("Mike posted")), "Mike's card relayed to Ana");
    await p.chat("m2", "Honestly I worry a dark cave will be hard to see on a phone");
    assert.match(p.last("m2"), /May I post this/);
    await p.chat("m2", "yes");
    const worry = p.cardsBy("m2").find((c) => c.kind === "objection");
    assert.ok(worry, "the worry became an objection card");
    assert.deepEqual(worry!.links, [{ kind: "card", value: card.id }]);

    const spent = p.hub.spent("m1") + p.hub.spent("m2");
    const calls = [...models.values()].map((m) => m.calls);
    process.stdout.write(`${p.said.map((s) => `[${s.memberId}] ${s.text}`).join("\n\n")}\n\nspent $${spent.toFixed(4)} calls ${JSON.stringify(calls)}\n`);
    assert.ok(models.get("m1")!.calls.pitch >= 1, "Sonnet wrote the pitch card");
    assert.ok(models.get("m1")!.calls.question >= 1, "Sonnet phrased interview questions");
    assert.ok(models.get("m2")!.calls.route + models.get("m2")!.calls.summarize >= 1, "Haiku routed or summarized");
    assert.ok(spent < 1, `spent $${spent}`);
  });

  it("T-16: the Haiku consent classifier reads unclear replies (a few cents)", { timeout: 120_000 }, async () => {
    const meter = new SpendMeter(0.1);
    const c = new ClaudeConsentClassifier(meter);
    const q = { question: "May I post this to the Board?" };
    assert.equal((await decideConsent({ ...q, reply: "eh not really" }, c)).answer, "no");
    assert.equal((await decideConsent({ ...q, reply: "I guess that works" }, c)).answer, "yes");
    assert.notEqual((await decideConsent({ ...q, reply: "the colours are nice" }, c)).answer, "yes");
    assert.equal((await decideConsent({ ...q, reply: "sure why not" }, c)).via, "regex");
    assert.ok(c.calls === 3 && meter.spentUsd < 0.1, `calls ${c.calls}, spent $${meter.spentUsd}`);
  });
});
