// UI-2: the buddy's yes/no questions carry quick-reply chips (buddy-say
// choices), and tapping a chip (its words sent as chat) does what the words say,
// with no model: the regexes in words.ts read every chip.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CONSENT_CHOICES, REACTION_CHOICES } from "../src/buddy.ts";
import { TestParty } from "./helpers.ts";

const MIKE = { id: "m1", name: "Mike" };
const ANA = { id: "m2", name: "Ana" };

async function toConsent(p: TestParty, id: string, pitch: string): Promise<void> {
  await p.join(id);
  await p.chat(id, "That little farming game, so relaxing", pitch, "ok", "ok", "ok");
  assert.match(p.last(id), /May I post this to the Board\?/);
}

describe("quick-reply chips", () => {
  it("chips are 2 to 4 short lines (the protocol's limits)", () => {
    for (const set of [CONSENT_CHOICES, REACTION_CHOICES]) {
      assert.ok(set.length >= 2 && set.length <= 4);
      for (const c of set) assert.ok(c.length >= 1 && c.length <= 60);
    }
  });

  it("the May-I question carries the consent chips; 'Yes, post it' posts the card", async () => {
    const p = new TestParty([MIKE, ANA]);
    await toConsent(p, "m1", "A cozy game where you grow glowing mushrooms in a cave");
    assert.deepEqual(p.lastChoices("m1"), [...CONSENT_CHOICES]);
    await p.chat("m1", CONSENT_CHOICES[0]);
    assert.equal(p.posts("m1").length, 1);
    assert.match(p.last("m1"), /Posted!/);
    assert.equal(p.lastChoices("m1"), undefined, "no chips on a plain statement");
  });

  it("'Change something' asks what to change and posts nothing; 'Drop it' drops it", async () => {
    const p = new TestParty([MIKE, ANA]);
    await toConsent(p, "m1", "A tiny racing game on a kitchen table");
    await p.chat("m1", CONSENT_CHOICES[1]);
    assert.match(p.last("m1"), /new line|What should I change\?/, "asks for the change");
    assert.equal(p.posts().length, 0);
    await p.chat("m1", CONSENT_CHOICES[2]);
    assert.match(p.last("m1"), /dropped/i);
    assert.equal(p.posts().length, 0);
  });

  it("a relayed card asks for a reaction with chips; 'Love it' is +1 and 'Not for me' is -1", async () => {
    const p = new TestParty([MIKE, ANA]);
    await p.join("m2");
    await p.chat("m2", "racing games", "A tiny racing game on a kitchen table", "ok", "ok", "ok", "yes");
    const first = p.postAs("m1", "Glow Caves", "Light the caves together.");
    await p.settle();
    assert.match(p.last("m2"), /Quick reaction\?/);
    assert.deepEqual(p.lastChoices("m2"), [...REACTION_CHOICES]);
    await p.chat("m2", REACTION_CHOICES[0]);
    assert.equal(p.board.cards.find((c) => c.id === first)!.votes.m2, 1);
    const second = p.postAs("m1", "Sky Rafts", "Float between islands.");
    await p.settle();
    assert.deepEqual(p.lastChoices("m2"), [...REACTION_CHOICES]);
    await p.chat("m2", REACTION_CHOICES[1]);
    assert.equal(p.board.cards.find((c) => c.id === second)!.votes.m2, -1);
  });
});
