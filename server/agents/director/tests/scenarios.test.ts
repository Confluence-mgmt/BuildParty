// T-13 acceptance: mocked-model scenarios for each group mode with 3 members.
// Every scenario must end with a schema-valid GameSoul.md and the party in
// the realize phase. Real packages/board logic, fake timers, no API key.
import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { findIp } from "../../../flow/src/guard.ts";
import { KITS } from "../../../flow/src/kits.ts";
import { linkValues } from "@buildparty/board";
import { FakeDirectorModel } from "../src/fake.ts";
import { TestParty } from "./helpers.ts";

function assertDone(p: TestParty): ReturnType<TestParty["gameSoul"]> {
  const g = p.gameSoul();
  assert.deepEqual(g.errors, [], `GameSoul.md is schema-valid:\n${g.md}`);
  assert.equal(p.state.party.phase, "realize", "party moved to realize");
  assert.equal(p.director.stage, "done");
  assert.ok(g.soul.mechanics.length >= 1 && g.soul.mechanics.length <= 3, "1 to 3 mechanics");
  assert.ok(KITS.some((k) => k.slug === g.soul.kit.slug), "kit is on the kit list");
  assert.equal(findIp(g.md), null, "no named IP in GameSoul.md");
  assert.deepEqual(p.refused, [], "the Board accepted every action");
  return g;
}

const COZY = ["Glow Garden", "A cozy game where you grow glowing mushrooms to light up a dark cave."];
const PVP = ["Mushroom Raiders", "A PvP arena where rival gardeners raid each other's mushroom patches."];
const JUMP = ["Spore Hop", "A platformer where you jump between giant mushrooms to reach the top of the forest."];

async function threePitches(p: TestParty): Promise<string[]> {
  await p.startIdeate();
  const a = await p.pitch("m1", COZY[0], COZY[1]);
  const b = await p.pitch("m2", PVP[0], PVP[1]);
  assert.equal(p.byDirector("merged").length, 0, "no merge until every connected member has pitched");
  const c = await p.pitch("m3", JUMP[0], JUMP[1]);
  return [a, b, c];
}

describe("everyone pitches", () => {
  it("clear winner: waits for all pitches, names conflicts, posts 2-3 merged cards, tallies, writes GameSoul", async () => {
    const p = new TestParty();
    const ids = await threePitches(p);
    const merged = p.byDirector("merged");
    assert.ok(merged.length >= 2 && merged.length <= 3, `2 or 3 merged cards, got ${merged.length}`);
    for (const m of merged) {
      assert.ok((m.parentIds ?? []).length >= 2, "merged cards carry parentIds");
      for (const id of m.parentIds ?? []) assert.ok(ids.includes(id));
    }
    const notes = p.byDirector("idea");
    assert.ok(notes.length >= 1, "overlaps and conflicts are named");
    assert.ok(notes.some((n) => /Mike wants cozy, Ana wants PvP: cozy base with PvP moments\?/.test(n.oneLine)), notes.map((n) => n.oneLine).join("\n"));
    assert.equal(p.director.stage, "vote");
    assert.match(p.statusText(), /Vote/);

    const [x, y] = p.voteCards();
    await p.vote("m1", x.id);
    await p.vote("m2", x.id);
    assert.equal(p.director.stage, "vote", "vote stays open until everyone voted");
    await p.vote("m3", y.id);
    const g = assertDone(p);
    assert.equal(p.director.result!.winnerId, x.id);
    assert.equal(g.soul.pitch.length > 0, true);
  });

  it("tie followed by a runoff", async () => {
    const p = new TestParty();
    await threePitches(p);
    const [a, b, c] = p.voteCards();
    assert.ok(c, "three merged cards for three different pitches");
    await p.vote("m1", a.id);
    await p.vote("m2", b.id);
    await p.vote("m3", c.id, -1);
    assert.equal(p.director.round, 2, "a tie opens a runoff");
    assert.deepEqual(p.director.voteIds, [a.id, b.id]);
    assert.match(p.statusText(), /Runoff/);
    const ac = p.state.cards.find((x) => x.id === a.id)!;
    assert.deepEqual(ac.votes, {}, "tied cards' votes are cleared for the runoff");
    await p.vote("m1", b.id);
    await p.vote("m2", b.id);
    await p.vote("m3", a.id);
    assertDone(p);
    assert.equal(p.director.result!.winnerId, b.id);
  });

  it("a member leaving mid-vote: their votes are withdrawn and the vote closes on the rest", async () => {
    const p = new TestParty();
    const [, , boPitch] = await threePitches(p);
    const [a, b] = p.voteCards();
    await p.vote("m3", b.id);
    await p.vote("m2", a.id);
    await p.vote("m1", a.id);
    assert.equal(p.director.stage, "done", "everyone voted: done");
    // Same again, but Bo leaves before voting.
    const q = new TestParty();
    await threePitches(q);
    const [qa, qb] = q.voteCards();
    await q.vote("m1", qa.id);
    await q.vote("m2", qb.id, -1);
    await q.vote("m2", qa.id);
    assert.equal(q.director.stage, "vote", "still waiting for Bo");
    await q.leave("m3");
    assertDone(q);
    assert.equal(q.director.result!.winnerId, qa.id);
    assert.ok(q.state.cards.some((c) => c.id === boPitch), "Bo's pitch stays on the Board");
  });

  it("host skips the wait; a vote with no votes ends on the first card", async () => {
    const p = new TestParty();
    await p.startIdeate();
    await p.pitch("m1", COZY[0], COZY[1]);
    await p.pitch("m2", JUMP[0], JUMP[1]);
    assert.equal(await p.director.skip("m2"), false, "only the host (or leader) can skip");
    assert.equal(await p.director.skip("m1"), true);
    await p.settle();
    const cards = p.voteCards();
    assert.equal(cards.length, 2, "two pitches still make two merged cards");
    await p.timeout();
    assertDone(p);
    assert.equal(p.director.result!.winnerId, cards[0].id);
  });

  it("a timeout or skip that lands while Opus is merging does not close the next vote", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const model = new FakeDirectorModel();
    const slowMerge = model.merge.bind(model);
    model.merge = async (req) => {
      await gate;
      return slowMerge(req);
    };
    const p = new TestParty(undefined, { model });
    await p.startIdeate();
    await p.pitch("m1", COZY[0], COZY[1]);
    await p.pitch("m2", PVP[0], PVP[1]);
    p.member("addCard", { authorId: "m3", kind: "pitch", title: JUMP[0], oneLine: JUMP[1], refs: [] });
    await new Promise((r) => setImmediate(r)); // the Director starts merging and waits on the model
    p.timers.fireAll(); // the pitch wait runs out mid-merge
    const skipped = p.director.skip("m1"); // and the host presses skip
    release();
    await skipped;
    await p.settle();
    assert.equal(p.director.stage, "vote", "the vote stays open");
    assert.ok(!p.log.some((l) => l.action === "tally"), "no tally ran");
    for (const m of ["m1", "m2", "m3"]) await p.vote(m, p.voteCards()[0].id);
    assertDone(p);
  });

  it("uses the Opus merge plan when it passes the checks", async () => {
    const model = new FakeDirectorModel({
      merge: [
        {
          notes: [{ kind: "conflict", text: "Mike wants calm, Ana wants raids: a cozy cave with timed raid nights?", cardIds: ["c1", "c2"] }],
          merged: [
            { title: "Cave Bloom", oneLine: "Grow glowing mushrooms by day and defend them in short raid nights.", parentIds: ["c1", "c2"] },
            { title: "Spore Climb", oneLine: "A platformer climbing giant glowing mushrooms you grow yourself.", parentIds: ["c1", "c3"] },
          ],
        },
      ],
    });
    const p = new TestParty(undefined, { model });
    await threePitches(p);
    assert.equal(model.calls.merge.length, 1);
    assert.deepEqual(p.voteCards().map((c) => c.title), ["Cave Bloom", "Spore Climb"]);
    for (const m of ["m1", "m2", "m3"]) await p.vote(m, p.voteCards()[1].id);
    const g = assertDone(p);
    assert.match(g.soul.genre, /Platformer/);
  });

  it("falls back to the built-in merge when the model's plan breaks the rules", async () => {
    const model = new FakeDirectorModel({
      merge: [{ notes: [], merged: [{ title: "Pokemon Caves", oneLine: "Catch Pikachu in caves.", parentIds: ["c1", "c2"] }, { title: "Bad", oneLine: "One parent only.", parentIds: ["c1"] }] }],
    });
    const p = new TestParty(undefined, { model });
    await threePitches(p);
    const titles = p.voteCards().map((c) => c.title);
    assert.ok(!titles.includes("Pokemon Caves"));
    assert.ok(p.voteCards().length >= 2);
    for (const m of ["m1", "m2", "m3"]) await p.vote(m, p.voteCards()[0].id);
    assertDone(p);
  });
});

describe("one leader", () => {
  it("leader override: the leader's pitch is the base; the leader accepts and rejects suggestions whatever others vote", async () => {
    const p = new TestParty(undefined, { mode: "leader", leaderId: "m2" });
    await p.startIdeate();
    const addOn = await p.pitch("m1", "Rope swing", "A grappling rope to swing between giant mushrooms.", "idea", ["to:m2"]);
    const worry = await p.pitch("m3", "Too dark", "A dark cave will be hard to see on a phone.", "objection", ["to:m2"]);
    assert.equal(p.director.stage, "collect", "waits for the leader's pitch");
    const base = await p.pitch("m2", COZY[0], COZY[1]);
    assert.equal(p.director.stage, "review");
    assert.equal(p.director.baseId, base);
    const fix = p.byDirector("idea").find((c) => linkValues(c, "card").includes(worry));
    assert.ok(fix, "the worry gets a fix card the leader can vote on");
    assert.ok(linkValues(fix!, "member").includes("m2"));
    assert.match(p.statusText(), /Ana: \+1 a suggestion/);

    await p.vote("m1", addOn);
    await p.vote("m3", addOn);
    await p.vote("m2", addOn, -1); // leader overrides the others
    assert.equal(p.director.stage, "review", "one suggestion left");
    await p.vote("m2", fix!.id);
    const g = assertDone(p);
    const win = p.state.cards.find((c) => c.id === p.director.result!.winnerId)!;
    assert.equal(win.kind, "merged");
    assert.deepEqual(win.parentIds, [base, fix!.id], "base plus the accepted fix only");
    assert.ok(!g.md.includes("grappling"), "the rejected add-on is not in the game");
  });

  it("an accepted add-on becomes a mechanic (at most 3)", async () => {
    const p = new TestParty(undefined, { mode: "leader", leaderId: "m1" });
    await p.startIdeate();
    await p.pitch("m1", JUMP[0], JUMP[1]);
    const a = await p.pitch("m2", "Rope swing", "Swing on a grappling rope between giant mushrooms", "idea");
    const b = await p.pitch("m3", "Bounce caps", "Bouncy mushroom caps launch you twice as high", "idea");
    const c = await p.pitch("m3", "Spore cloud", "Spore clouds slow you down for a moment", "idea");
    const d = await p.pitch("m2", "Firefly trail", "Fireflies mark the safest path upward", "idea");
    for (const id of [a, b, c]) await p.vote("m1", id);
    assert.equal(p.director.stage, "review");
    await p.vote("m1", d);
    const g = assertDone(p);
    assert.equal(g.soul.mechanics.length, 3);
    assert.ok(g.soul.mechanics.some((m) => /grappling rope/.test(m)));
    assert.ok(g.soul.later.some((l) => /Fireflies/.test(l)), "a fourth mechanic is parked in Later");
  });

  it("T-15b: the pitch never promises an add-on parked in Later (built-in wording)", async () => {
    const p = new TestParty(undefined, { mode: "leader", leaderId: "m1" });
    await p.startIdeate();
    await p.pitch("m1", JUMP[0], JUMP[1]);
    const ids = [
      await p.pitch("m2", "Rope swing", "Swing on a grappling rope between giant mushrooms", "idea"),
      await p.pitch("m3", "Bounce caps", "Bouncy mushroom caps launch you twice as high", "idea"),
      await p.pitch("m3", "Spore cloud", "Spore clouds slow you down for a moment", "idea"),
      await p.pitch("m2", "Firefly trail", "Fireflies mark the safest path upward", "idea"),
    ];
    for (const id of ids) await p.vote("m1", id);
    const g = assertDone(p);
    assert.ok(g.soul.later.some((l) => /Fireflies/.test(l)), "the fourth add-on is parked");
    assert.doesNotMatch(g.soul.pitch, /firefl/i, "GameSoul's pitch does not promise it");
    const win = p.state.cards.find((c) => c.id === p.director.result!.winnerId)!;
    assert.doesNotMatch(win.oneLine, /firefl/i, "nor does the winning card on the Board");
    assert.match(win.oneLine, /grappling rope/, "the kept add-ons are still named");
    assert.equal(win.parentIds!.length, 5, "every accepted card stays a parent (the parked one too)");
  });

  it("T-15b: Opus folds in only the kept add-ons, and a pitch that still names a parked one is rewritten", async () => {
    const model = new FakeDirectorModel({ foldIn: [{ title: "Spore Hop, together", oneLine: "Climb a giant mushroom forest with a grappling rope, bouncy caps, spore clouds and fireflies lighting the way." }] });
    const p = new TestParty(undefined, { mode: "leader", leaderId: "m1", model });
    await p.startIdeate();
    await p.pitch("m1", JUMP[0], JUMP[1]);
    const ids = [
      await p.pitch("m2", "Rope swing", "Swing on a grappling rope between giant mushrooms", "idea"),
      await p.pitch("m3", "Bounce caps", "Bouncy mushroom caps launch you twice as high", "idea"),
      await p.pitch("m3", "Spore cloud", "Spore clouds slow you down for a moment", "idea"),
      await p.pitch("m2", "Firefly trail", "Fireflies mark the safest path upward", "idea"),
    ];
    for (const id of ids) await p.vote("m1", id);
    const g = assertDone(p);
    assert.equal(model.calls.foldIn.length, 1);
    assert.deepEqual(model.calls.foldIn[0].accepted.map((a) => a.title), ["Rope swing", "Bounce caps", "Spore cloud"], "the parked add-on is not sent to Opus");
    assert.ok(g.soul.later.some((l) => /Fireflies/.test(l)));
    assert.doesNotMatch(g.soul.pitch, /firefl/i, "a model pitch naming the parked add-on is rebuilt from the base");
    assert.match(g.soul.pitch, /giant mushrooms/, "the rebuilt pitch starts from the leader's base");
    const win = p.state.cards.find((c) => c.id === p.director.result!.winnerId)!;
    assert.doesNotMatch(win.oneLine, /firefl/i, "the Board card falls back to the built-in wording too");
  });

  it("T-15b: a clean Opus line is kept (ordinary words shared with a parked card are not a promise)", async () => {
    const line = "Climb upward through a giant mushroom forest on a grappling rope, bouncy caps and spore clouds.";
    const model = new FakeDirectorModel({ foldIn: [{ title: "Spore Hop, together", oneLine: line }] });
    const p = new TestParty(undefined, { mode: "leader", leaderId: "m1", model });
    await p.startIdeate();
    await p.pitch("m1", JUMP[0], JUMP[1]);
    const ids = [
      await p.pitch("m2", "Rope swing", "Swing on a grappling rope between giant mushrooms", "idea"),
      await p.pitch("m3", "Bounce caps", "Bouncy mushroom caps launch you twice as high", "idea"),
      await p.pitch("m3", "Spore cloud", "Spore clouds slow you down for a moment", "idea"),
      await p.pitch("m2", "Firefly trail", "Fireflies mark the safest path upward", "idea"),
    ];
    for (const id of ids) await p.vote("m1", id);
    const g = assertDone(p);
    const win = p.state.cards.find((c) => c.id === p.director.result!.winnerId)!;
    assert.equal(win.oneLine, line, "the model's line is used on the Board");
    assert.equal(g.soul.pitch, line, "and in GameSoul.md");
  });

  it("T-15b: an accepted pitch card that shares a word with a parked idea stays in the pitch (Board and GameSoul agree)", async () => {
    const p = new TestParty(undefined, { mode: "leader", leaderId: "m1" });
    await p.startIdeate();
    await p.pitch("m1", JUMP[0], JUMP[1]);
    const night = await p.pitch("m2", "Night climb", "Climb at night while fireflies glow in the canopy");
    const ids = [
      await p.pitch("m2", "Rope swing", "Swing on a grappling rope between giant mushrooms", "idea"),
      await p.pitch("m3", "Bounce caps", "Bouncy mushroom caps launch you twice as high", "idea"),
      await p.pitch("m3", "Spore cloud", "Spore clouds slow you down for a moment", "idea"),
      await p.pitch("m2", "Firefly trail", "Fireflies mark the safest path upward", "idea"),
    ];
    for (const id of [night, ...ids]) await p.vote("m1", id);
    const g = assertDone(p);
    assert.ok(g.soul.later.some((l) => /Fireflies mark/.test(l)), "the fourth idea is parked");
    const win = p.state.cards.find((c) => c.id === p.director.result!.winnerId)!;
    assert.match(win.oneLine, /at night/, "the accepted pitch is folded in on the Board");
    assert.equal(g.soul.pitch, win.oneLine, "GameSoul's pitch matches the Board card");
  });

  it("T-15b: an add-on parked as scope creep is not promised either", async () => {
    const p = new TestParty(undefined, { mode: "leader", leaderId: "m1" });
    await p.startIdeate();
    await p.pitch("m1", JUMP[0], JUMP[1]);
    const a = await p.pitch("m2", "Rope swing", "Swing on a grappling rope between giant mushrooms", "idea");
    const b = await p.pitch("m3", "Mushroom crafting", "A crafting system to build mushroom ladders", "idea");
    await p.vote("m1", a);
    await p.vote("m1", b);
    const g = assertDone(p);
    assert.ok(g.soul.later.some((l) => /crafting/i.test(l)), "crafting is parked");
    assert.doesNotMatch(g.soul.pitch, /crafting/i, "and not promised in the pitch");
    assert.match(g.soul.pitch, /grappling rope/);
  });

  it("no suggestions: the leader's pitch wins on the host's skip", async () => {
    const p = new TestParty(undefined, { mode: "leader", leaderId: "m3" });
    await p.startIdeate();
    const base = await p.pitch("m3", JUMP[0], JUMP[1]);
    assert.equal(p.director.stage, "review", "the others still get a say");
    assert.match(p.statusText(), /Any add-ons or worries for Bo/);
    await p.vote("m2", base);
    assert.equal(p.director.stage, "review", "Mike has not had his say yet");
    assert.equal(await p.director.skip("m1"), true, "the host skips");
    await p.settle();
    assertDone(p);
    assert.equal(p.director.result!.winnerId, base);
  });
});

describe("inspire us", () => {
  it("4 vibe chips, a vote, 3 pitch cards, a vote, GameSoul", async () => {
    const p = new TestParty(undefined, { mode: "inspire" });
    await p.startIdeate();
    const vibes = p.byDirector("idea");
    assert.equal(vibes.length, 4, "4 vibe chips");
    const cozy = vibes.find((v) => linkValues(v, "vibe").includes("cozy"))!;
    const silly = vibes.find((v) => linkValues(v, "vibe").includes("silly"))!;
    await p.vote("m1", cozy.id);
    await p.vote("m2", cozy.id);
    await p.vote("m3", silly.id);
    const pitches = p.byDirector("pitch");
    assert.equal(pitches.length, 3, "3 pitch cards for the vibe");
    assert.ok(pitches.every((c) => linkValues(c, "vibe").includes("cozy")));
    for (const m of ["m1", "m2", "m3"]) await p.vote(m, pitches[1].id);
    const g = assertDone(p);
    assert.equal(g.soul.tone, "Calm and cozy");
  });

  it("a vibe tie goes to the host's pick; a pitch tie goes to a runoff; Opus pitches are used", async () => {
    const model = new FakeDirectorModel({
      inspire: [[
        { title: "Kite Race", oneLine: "Race paper kites through a windy canyon, dodging gusts." },
        { title: "Balloon Pop", oneLine: "Pop rising balloons with a slingshot before they escape." },
        { title: "Snail Sprint", oneLine: "Steer a speedy snail along a garden wall before the rain comes." },
      ]],
    });
    const p = new TestParty(undefined, { mode: "inspire", model });
    await p.startIdeate();
    const v = (id: string) => p.byDirector("idea").find((c) => linkValues(c, "vibe").includes(id))!.id;
    await p.vote("m1", v("skill"));
    await p.vote("m2", v("silly"));
    await p.vote("m3", v("story"));
    assert.equal(p.director.vibeId, "skill", "host's vibe breaks the tie");
    assert.deepEqual(p.voteCards().map((c) => c.title), ["Kite Race", "Balloon Pop", "Snail Sprint"]);
    const [a, b] = p.voteCards();
    await p.vote("m1", a.id);
    await p.vote("m2", b.id);
    await p.vote("m3", p.voteCards()[2].id, -1);
    assert.equal(p.director.round, 2);
    for (const m of ["m1", "m2", "m3"]) await p.vote(m, b.id);
    assertDone(p);
    assert.equal(p.director.result!.winnerId, b.id);
  });
});

describe("mode switch mid-phase", () => {
  it("everyone to leader mid-vote keeps every card and vote, then the leader finishes", async () => {
    const p = new TestParty();
    const [mike, ana, bo] = await threePitches(p);
    const [a] = p.voteCards();
    await p.vote("m1", a.id);
    const before = structuredClone(p.state.cards);
    p.client("m1", { type: "set-mode", mode: "leader", leaderId: "m2" });
    await p.settle();
    for (const c of before) {
      const now = p.state.cards.find((x) => x.id === c.id);
      assert.ok(now, `card ${c.id} kept`);
      assert.deepEqual(now!.votes, c.votes, `votes on ${c.id} kept`);
    }
    assert.equal(p.director.stage, "review");
    assert.equal(p.director.baseId, ana, "Ana's pitch is the base");
    await p.vote("m2", mike);
    await p.vote("m2", bo, -1);
    assertDone(p);
    const win = p.state.cards.find((c) => c.id === p.director.result!.winnerId)!;
    assert.deepEqual(win.parentIds, [ana, mike]);
  });

  it("everyone to inspire keeps pitches; the vibes take over", async () => {
    const p = new TestParty();
    await p.startIdeate();
    const mine = await p.pitch("m1", COZY[0], COZY[1]);
    p.client("m1", { type: "set-mode", mode: "inspire" });
    await p.settle();
    assert.ok(p.state.cards.some((c) => c.id === mine));
    assert.equal(p.director.stage, "vibes");
    const story = p.byDirector("idea").find((c) => linkValues(c, "vibe").includes("story"))!;
    for (const m of ["m1", "m2", "m3"]) await p.vote(m, story.id);
    await p.timeout(); // nobody votes on the pitches: the first one wins
    assertDone(p);
  });
});
