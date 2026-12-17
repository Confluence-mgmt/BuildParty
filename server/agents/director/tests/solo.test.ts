// Spec "Edge cases: Solo player" (T-32b): a party of one still works. The
// Director plays the "other friends" role in ideation with 2 counter-pitches.
// Mocked models, real packages/board logic, fake timers.
import { strict as assert } from "node:assert";
import { test } from "node:test";
import { linkValues } from "@buildparty/board";
import { DIRECTOR } from "@buildparty/protocol";
import { findIp } from "../../../flow/src/guard.ts";
import { FakeDirectorModel } from "../src/fake.ts";
import { counterPitches } from "../src/merge.ts";
import { budgets } from "../../../budget/src/registry.ts";
import { SpendMeter } from "../src/model.ts";
import { TestParty } from "./helpers.ts";

const SOLO = [{ id: "m1", name: "Mike" }];
const COZY = ["Glow Garden", "A cozy game where you grow glowing mushrooms to light up a dark cave."];

test("Solo player: the Director plays the other friends with 2 counter-pitches, the friend votes, GameSoul is written", async () => {
  const p = new TestParty(SOLO);
  await p.startIdeate();
  const mine = await p.pitch("m1", COZY[0], COZY[1]);
  const counters = p.byDirector("pitch");
  assert.equal(counters.length, 2, "two counter-pitches");
  for (const c of counters) {
    assert.deepEqual(linkValues(c, "card"), [mine]);
    assert.notEqual(c.oneLine, COZY[1]);
    assert.equal(findIp(`${c.title} ${c.oneLine}`), null);
  }
  assert.equal(p.director.stage, "vote");
  assert.deepEqual(p.director.voteIds, [mine, ...counters.map((c) => c.id)]);
  assert.match(p.statusText(), /Building solo, so I'm playing the other friends: 2 counter-pitches/);
  await p.vote("m1", counters[1].id);
  assert.equal(p.director.stage, "done");
  assert.equal(p.director.result?.winnerId, counters[1].id);
  assert.equal(p.state.party.phase, "realize");
  assert.deepEqual(p.gameSoul().errors, []);
});

test("Solo player: a vote that runs out keeps the friend's own pitch; a restart reuses the counter-pitches", async () => {
  const p = new TestParty(SOLO);
  await p.startIdeate();
  const mine = await p.pitch("m1", COZY[0], COZY[1]);
  const first = p.byDirector("pitch").map((c) => c.id);
  // The Director restarts on the same Board (a server restart): no new counters.
  await p.director.onBoardEvents([{ type: "mode-set", mode: "everyone", previous: "everyone" } as never]);
  await p.settle();
  assert.deepEqual(p.byDirector("pitch").map((c) => c.id), first);
  await p.timeout();
  assert.equal(p.director.result?.winnerId, mine, "no votes: the first card, the friend's own");
});

test("Solo player: Opus counter-pitches are used when they pass the checks, else the built-in ones", async () => {
  const good = new FakeDirectorModel({ counter: [[{ title: "Night Shift", oneLine: "Guard the mushroom cave from hungry moths until sunrise." }, { title: "Spore Courier", oneLine: "Race spores between caves before they wilt." }]] });
  const p = new TestParty(SOLO, { model: good });
  await p.startIdeate();
  await p.pitch("m1", COZY[0], COZY[1]);
  assert.deepEqual(p.byDirector("pitch").map((c) => c.title), ["Night Shift", "Spore Courier"]);
  assert.equal(good.calls.counter.length, 1);

  const bad = new FakeDirectorModel({ counter: [[{ title: "Pokemon Garden", oneLine: "Catch pokemon in the garden." }, { title: COZY[0], oneLine: COZY[1] }]] });
  const q = new TestParty(SOLO, { model: bad });
  await q.startIdeate();
  const id = await q.pitch("m1", COZY[0], COZY[1]);
  const built = counterPitches({ id, author: "Mike", title: COZY[0], oneLine: COZY[1] });
  assert.deepEqual(q.byDirector("pitch").map((c) => c.title), built.map((c) => c.title), "IP and copies fall back to the built-in twists");
});

test("Solo player: leader mode on your own gets counter-pitches as suggestions to take or pass", async () => {
  const p = new TestParty(SOLO, { mode: "leader", leaderId: "m1" });
  await p.startIdeate();
  const base = await p.pitch("m1", COZY[0], COZY[1]);
  assert.equal(p.director.stage, "review");
  const ideas = p.cards((c) => c.authorId === DIRECTOR && c.kind === "idea" && c.title.startsWith("Counter-pitch"));
  assert.equal(ideas.length, 2);
  assert.match(p.statusText(), /Mike: \+1 a suggestion to take it/);
  await p.vote("m1", ideas[0].id, 1);
  await p.vote("m1", ideas[1].id, -1);
  assert.equal(p.director.stage, "done");
  const win = p.state.cards.find((c) => c.id === p.director.result!.winnerId)!;
  assert.deepEqual(win.parentIds, [base, ideas[0].id]);
});

test("Solo player: two friends still merge as before (no counter-pitches)", async () => {
  const p = new TestParty([
    { id: "m1", name: "Mike" },
    { id: "m2", name: "Ana" },
  ]);
  await p.startIdeate();
  await p.pitch("m1", COZY[0], COZY[1]);
  await p.pitch("m2", "Spore Hop", "A platformer where you jump between giant mushrooms to reach the top.");
  assert.equal(p.byDirector("pitch").length, 0);
});

test("Cost runaway: the Director's Opus spend lands on the party's budget meter", async () => {
  budgets.reset();
  const meter = new SpendMeter(5);
  const model = new FakeDirectorModel({});
  (model as unknown as { counter: (r: unknown) => Promise<unknown> }).counter = async () => {
    meter.add({ input_tokens: 2000, output_tokens: 500 });
    return null;
  };
  const p = new TestParty(SOLO, { model });
  await p.startIdeate();
  await p.pitch("m1", COZY[0], COZY[1]);
  const v = budgets.party("p1").view();
  assert.ok(v.spentUsd > 0);
  assert.deepEqual(v.perAgent.map((a) => a.agent), ["director"]);
});
