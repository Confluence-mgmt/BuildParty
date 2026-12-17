// T-12 acceptance: scripted conversations with mocked (or no) models. Each path
// must emit the right Board actions and never post without a yes.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { FakeBuddyModel } from "../src/fake.ts";
import { TestParty } from "./helpers.ts";

const MIKE = { id: "m1", name: "Mike" };
const ANA = { id: "m2", name: "Ana" };
const LEO = { id: "m3", name: "Leo" };

/** Greet, warm up, pitch, then take the defaults for genre, core loop and mechanics. */
async function interview(p: TestParty, id: string, pitch: string): Promise<void> {
  await p.join(id);
  await p.chat(id, "That little farming game, so relaxing", pitch, "ok", "ok", "ok");
}

function noIp(text: string): void {
  assert.doesNotMatch(text, /pok[eé]mon|pikachu|mario|zelda|minecraft/i);
}

describe("normal path", () => {
  it("greets, interviews with the T-06 steps, asks May I, posts only after yes", async () => {
    const p = new TestParty([MIKE, ANA]);
    await p.join("m1");
    const hello = p.last("m1");
    assert.match(hello, /Mike/);
    assert.match(hello, /Mike's buddy/);
    assert.equal((hello.match(/\?/g) ?? []).length, 1, "one warm-up question");

    await p.chat("m1", "That little farming game, so relaxing");
    assert.match(p.last("m1"), /One sentence: what kind of game/);
    await p.chat("m1", "A cozy game where you grow glowing mushrooms in a cave");
    assert.match(p.last("m1"), /genre/i);
    assert.match(p.last("m1"), /a\) /, "options are lettered");
    await p.chat("m1", "ok");
    assert.match(p.last("m1"), /loop/i);
    await p.chat("m1", "ok");
    assert.match(p.last("m1"), /mechanic/i);
    await p.chat("m1", "ok");

    assert.match(p.last("m1"), /May I post this to the Board\?/);
    assert.match(p.last("m1"), /glowing mushrooms/);
    assert.equal(p.posts().length, 0, "nothing posted before consent");

    await p.chat("m1", "yes");
    assert.equal(p.posts().length, 1);
    const [card] = p.cardsBy("m1");
    assert.equal(card.kind, "pitch");
    assert.match(card.oneLine, /glowing mushrooms/);
    assert.match(p.last("m1"), /Posted!/);
  });

  it("uses Sonnet's pitch card and Haiku's wording when a model is set", async () => {
    const models: FakeBuddyModel[] = [];
    const p = new TestParty([MIKE, ANA], { modelFor: (_id, meter) => (models.push(new FakeBuddyModel(meter)), models.at(-1)) });
    await interview(p, "m1", "A cozy game where you grow glowing mushrooms in a cave");
    await p.chat("m1", "yep");
    const [card] = p.cardsBy("m1");
    assert.equal(card.title, "Moonlit Garden Run");
    const m = models[0];
    assert.ok(m.count("pitch") >= 1, "pitch written by the model");
    assert.ok(m.count("chat") >= 2, "greeting and warm-up reaction worded by the model");
    assert.ok(m.flow.questionCalls.length >= 3, "interview questions phrased through the T-06 flow model");
  });

  it("relays the card to the other friends and their reaction becomes a vote", async () => {
    const p = new TestParty([MIKE, ANA, LEO]);
    await interview(p, "m1", "A cozy game where you grow glowing mushrooms in a cave");
    await p.join("m2");
    await p.chat("m2", "racing games");
    // Ana is mid-interview: the relay waits.
    await p.chat("m1", "yes");
    assert.ok(!p.linesFor("m2").some((l) => l.includes("Mike posted")), "no relay while interviewing");

    await p.chat("m2", "A tiny racing game on a kitchen table", "ok", "ok", "ok", "yes");
    const relay = p.linesFor("m2").find((l) => l.includes("Mike posted"));
    assert.ok(relay, "relayed once Ana's card is posted");
    assert.match(relay!, /Quick reaction\?/);

    await p.chat("m2", "what is this?");
    assert.match(p.last("m2"), /It's Mike's card/);
    assert.equal(p.posts("m2").length, 1, "a question is not an add-on");
    await p.chat("m2", "love it, add dragons");
    assert.match(p.last("m2"), /add-on[\s\S]*May I post this/);
    assert.equal(p.votes("m2").length, 0, "an add-on is not a vote");
    await p.chat("m2", "drop it");
    const second = p.postAs("m1", "Second Idea", "Another idea from Mike to react to.");
    await p.settle();
    await p.chat("m2", "love it!");
    assert.equal(p.board.cards.find((c) => c.id === second)!.votes.m2, 1);
    assert.equal(p.votes("m2").length, 1);

    // Leo was idle (not joined): relays reach him when he is free; "not for me" is a -1.
    await p.join("m3");
    await p.chat("m3", "puzzle games", "A puzzle about folding paper boats", "ok", "ok", "ok", "yes");
    const leoLines = p.linesFor("m3");
    assert.ok(leoLines.some((l) => l.includes("Mike posted") || l.includes("Ana posted")));
    await p.chat("m3", "not for me");
    await p.chat("m3", "love it");
    const leoVotes = p.votes("m3").map((v) => (v.action.type === "vote" ? v.action.input.value : 0));
    assert.deepEqual(leoVotes.sort(), [-1, 1]);
    assert.equal(p.posts("m3").length, 1, "votes are not posts");
  });
});

describe("frozen friend", () => {
  it("'I don't know' everywhere: 4 vibes, defaults, still asks before posting", async () => {
    const p = new TestParty([MIKE, ANA]);
    await p.join("m2");
    await p.chat("m2", "idk", "I don't know");
    const vibes = p.last("m2");
    assert.match(vibes, /a\) Cozy/);
    assert.match(vibes, /d\) Silly/);
    await p.chat("m2", "dunno", "?", "no idea", "whatever");
    assert.match(p.last("m2"), /May I post this to the Board\?/);
    assert.equal(p.posts().length, 0);
    await p.chat("m2", "sure");
    assert.equal(p.posts("m2").length, 1);
    assert.match(p.cardsBy("m2")[0].oneLine, /platformer|dash|tricky/i, "the recommended vibe's pitch");
  });
});

describe("friend says no", () => {
  it("never posts on no, unclear, 'yes but' or drop", async () => {
    const p = new TestParty([MIKE, ANA]);
    await interview(p, "m1", "A cozy game where you grow glowing mushrooms in a cave");
    await p.chat("m1", "no");
    assert.match(p.last("m1"), /nothing's posted/i);
    await p.chat("m1", "make it about a sleepy dragon who bakes bread at night");
    assert.match(p.last("m1"), /new line in full/, "no model: the buddy does not guess a rewrite");
    await p.chat("m1", "A cozy game where a sleepy dragon bakes bread at night");
    assert.match(p.last("m1"), /Use this as the new line\?/);
    await p.chat("m1", "yes");
    assert.match(p.last("m1"), /sleepy dragon/);
    assert.match(p.last("m1"), /May I post this/);
    assert.equal(p.posts().length, 0, "the yes to the new line is not a yes to post");
    await p.chat("m1", "hmm");
    assert.match(p.last("m1"), /Just checking/);
    await p.chat("m1", "yes but shorter");
    assert.match(p.last("m1"), /What should I change/);
    await p.chat("m1", "drop it");
    assert.match(p.last("m1"), /Nothing was posted/);
    assert.equal(p.posts().length, 0);
    assert.equal(p.board.cards.length, 0);
    // Afterwards the buddy is idle; small talk does not post either.
    await p.chat("m1", "lol ok");
    assert.equal(p.posts().length, 0);
  });

  it("a hedged ok or a question at the consent step never posts", async () => {
    const p = new TestParty([MIKE, ANA]);
    await interview(p, "m1", "A cozy game where you grow glowing mushrooms in a cave");
    await p.chat("m1", "ok, just make the title shorter");
    assert.equal(p.posts().length, 0);
    assert.match(p.last("m1"), /What should I change|new line in full/);
    await p.chat("m1", "drop it");

    await interview(p, "m2", "A tiny racing game on a kitchen table");
    await p.chat("m2", "what is the board?");
    assert.equal(p.posts().length, 0);
    assert.match(p.last("m2"), /nothing goes there unless you say yes/);
    assert.match(p.last("m2"), /May I post/);
    assert.doesNotMatch(p.last("m2"), /What is the board/, "the question did not become the card");
    await p.chat("m2", "yes?", "okay so what happens next?", "sure, what's a pitch card?");
    assert.equal(p.posts().length, 0);
    await p.chat("m2", "yes");
    assert.equal(p.posts().length, 1);
    assert.match(p.cardsBy("m2")[0].oneLine, /kitchen table/);
  });

  it("praise that is not a plain yes keeps the pitch and asks again", async () => {
    const p = new TestParty([MIKE, ANA]);
    await interview(p, "m1", "A cozy game where you grow glowing mushrooms in a cave");
    for (const t of ["I love it, post it", "sounds good to me", "yes, thank you so much", "post it tomorrow"]) {
      await p.chat("m1", t);
      assert.match(p.last("m1"), /Just checking/, t);
    }
    assert.equal(p.posts().length, 0);
    await p.chat("m1", "yes");
    assert.match(p.cardsBy("m1")[0].oneLine, /glowing mushrooms/);
  });

  it("a change asked as a question goes to the model's rewrite (and asks for a full line without one)", async () => {
    const p = new TestParty([MIKE, ANA], { modelFor: (_id, meter) => new FakeBuddyModel(meter) });
    await interview(p, "m1", "A cozy game where you grow glowing mushrooms in a cave");
    await p.chat("m1", "can you make it about dragons");
    assert.match(p.last("m1"), /reworked: can you make it about dragons/);
    await p.chat("m1", "could you add a sleepy cat?");
    assert.match(p.last("m1"), /reworked: could you add a sleepy cat/);
    assert.equal(p.posts().length, 0);
    await p.chat("m1", "sure why not");
    assert.equal(p.posts().length, 1);

    const q = new TestParty([MIKE, ANA]);
    await interview(q, "m1", "A cozy game where you grow glowing mushrooms in a cave");
    await q.chat("m1", "can you make it about dragons");
    assert.match(q.last("m1"), /new line in full/);
  });

  it("a yes or 'it's fine' after a no keeps the pitch and asks again", async () => {
    for (const after of [["yes"], ["actually it's fine"], ["ok post it as is"], ["keep it the same"], ["nevermind, it's fine"]]) {
      const p = new TestParty([MIKE, ANA]);
      await interview(p, "m1", "A cozy game where you grow glowing mushrooms in a cave");
      await p.chat("m1", "no", ...after);
      assert.equal(p.posts().length, 0, after[0]);
      assert.match(p.last("m1"), /glowing mushrooms[\s\S]*May I post/, after[0]);
      await p.chat("m1", "yes");
      assert.equal(p.posts().length, 1, after[0]);
      assert.match(p.cardsBy("m1")[0].oneLine, /^A cozy game where you grow glowing mushrooms in a cave\.?$/, after[0]);
    }
  });

  it("'keep it' phrases are not drops, and a dropped pitch can come back", async () => {
    const p = new TestParty([MIKE, ANA]);
    await interview(p, "m1", "A cozy game where you grow glowing mushrooms in a cave");
    await p.chat("m1", "leave it as is");
    assert.doesNotMatch(p.last("m1"), /dropped/);
    await p.chat("m1", "drop it");
    assert.match(p.last("m1"), /dropped/);
    await p.chat("m1", "bring my pitch back");
    assert.match(p.last("m1"), /glowing mushrooms[\s\S]*May I post/);
    await p.chat("m1", "yes");
    assert.equal(p.posts().length, 1);
  });

  it("ordinary replies never rewrite the card; renames need a real name; undo and 'the original' restore", async () => {
    const p = new TestParty([MIKE, ANA]);
    const ORIGINAL = "A cozy game where you grow glowing mushrooms in a cave";
    await interview(p, "m1", ORIGINAL);
    for (const t of [
      "add it to the board", "use it", "make it so", "make sure it's short", "make it happen", "make it official", "make it live",
      "make it so please", "add it to the board please", "use the old one", "give it to them", "let it rip", "make it better",
      "change it to be shorter", "give it a better name", "call it a day", "rename it to", "name it better", "make the title shorter",
      "call it something cooler", "just post it already", "the original is better",
    ]) {
      await p.chat("m1", t);
      assert.equal(p.posts().length, 0, t);
      const d = p.hub.store instanceof Object ? (await p.hub.store.load("m1"))!.data.draft : undefined;
      if (d) assert.deepEqual([d.title, d.oneLine], ["Cozy game", ORIGINAL], t);
      if (p.last("m1").includes("dropped")) assert.fail(`${t} dropped the card`);
    }
    await p.chat("m1", "call it Moon Farm, yes");
    assert.match(p.last("m1"), /"Moon Farm": A cozy game/);
    await p.chat("m1", "change the title to Spore Song");
    assert.match(p.last("m1"), /"Spore Song": A cozy game/);
    await p.chat("m1", "undo");
    assert.match(p.last("m1"), /"Moon Farm": A cozy game/);
    await p.chat("m1", "no, the original");
    assert.match(p.last("m1"), /"Cozy game": A cozy game/);
    await p.chat("m1", "call it Spore Song", "no", "A cozy game where a sleepy dragon bakes bread at night", "yes");
    assert.match(p.last("m1"), /"Spore Song": A cozy game where a sleepy dragon/);
    await p.chat("m1", "go back");
    assert.match(p.last("m1"), /"Spore Song": A cozy game where you grow glowing mushrooms/);
    assert.equal(p.posts().length, 0);
    await p.chat("m1", "yes");
    assert.deepEqual([p.cardsBy("m1")[0].title, p.cardsBy("m1")[0].oneLine], ["Spore Song", ORIGINAL]);
  });

  it("chatter at the consent or editing step never replaces the line", async () => {
    const ORIGINAL = "A cozy game where you grow glowing mushrooms in a cave";
    for (const t of ["players will love it", "you nailed it buddy", "we can talk about it later", "the game sounds really fun", "you decide for me", "a little too long maybe"]) {
      const p = new TestParty([MIKE, ANA]);
      await interview(p, "m1", ORIGINAL);
      await p.chat("m1", t);
      assert.match(p.last("m1"), /Just checking/, t);
      await p.chat("m1", "yes");
      assert.equal(p.cardsBy("m1")[0].oneLine, ORIGINAL, t);
    }
    for (const t of ["you know what, it's good", "we should wait for Ana first"]) {
      const p = new TestParty([MIKE, ANA]);
      await interview(p, "m1", ORIGINAL);
      await p.chat("m1", "no", t);
      assert.match(p.last("m1"), /Use this as the new line\?|May I post/, t);
      if (/Use this/.test(p.last("m1"))) await p.chat("m1", "keep it");
      assert.match(p.last("m1"), /May I post/, t);
      await p.chat("m1", "yes");
      assert.equal(p.cardsBy("m1")[0].oneLine, ORIGINAL, t);
    }
  });

  it("a typed line waiting for confirmation does not survive a rejoin", async () => {
    const ORIGINAL = "A cozy game where you grow glowing mushrooms in a cave";
    const p = new TestParty([MIKE, ANA]);
    await interview(p, "m1", ORIGINAL);
    await p.chat("m1", "no", "players will love it");
    assert.match(p.last("m1"), /Use this as the new line\?/);
    await p.join("m1");
    await p.chat("m1", "no", "yes", "yes");
    assert.equal(p.cardsBy("m1")[0].oneLine, ORIGINAL);
  });

  it("a change request led by a yes word is applied (model) or asked about (no model), never dropped", async () => {
    const withModel = new TestParty([MIKE, ANA], { modelFor: (_id, meter) => new FakeBuddyModel(meter) });
    await interview(withModel, "m1", "A cozy game where you grow glowing mushrooms in a cave");
    await withModel.chat("m1", "ok, make it about dragons");
    assert.match(withModel.last("m1"), /reworked: ok, make it about dragons/);
    await withModel.chat("m1", "no", "yes, make it about dragons");
    assert.match(withModel.last("m1"), /reworked: yes, make it about dragons/);
    assert.equal(withModel.posts().length, 0);

    for (const t of ["yes and add dragons", "yes, also make it about dragons", "love it, but add dragons", "yes please, and add dragons"]) {
      const m = new TestParty([MIKE, ANA], { modelFor: (_id, meter) => new FakeBuddyModel(meter) });
      await interview(m, "m1", "A cozy game where you grow glowing mushrooms in a cave");
      await m.chat("m1", t);
      assert.match(m.last("m1"), /reworked: /, t);
      const n = new TestParty([MIKE, ANA]);
      await interview(n, "m1", "A cozy game where you grow glowing mushrooms in a cave");
      await n.chat("m1", t);
      assert.match(n.last("m1"), /new line in full/, t);
      await n.chat("m1", "no", "I already said, make it about dragons");
      assert.match(n.last("m1"), /new line in full/, t);
      assert.equal(m.posts().length + n.posts().length, 0, t);
    }

    const noModel = new TestParty([MIKE, ANA]);
    await interview(noModel, "m1", "A cozy game where you grow glowing mushrooms in a cave");
    for (const t of ["ok, make it about dragons", "yeah add a double jump", "yes but shorter"]) {
      await noModel.chat("m1", t);
      assert.match(noModel.last("m1"), /new line in full|What should I change/, t);
    }
    assert.equal(noModel.posts().length, 0);
  });

  it("'yes, and add a cat' to a typed line keeps that line as the base", async () => {
    const withModel = new TestParty([MIKE, ANA], { modelFor: (_id, meter) => new FakeBuddyModel(meter, { pitch: (r) => (r.current ? { title: r.current.title, oneLine: `${r.current.oneLine.replace(/[.]$/, "")}, plus a cat` } : null) }) });
    await interview(withModel, "m1", "A cozy game where you grow glowing mushrooms in a cave");
    await withModel.chat("m1", "no", "A dragon bakery floating in the clouds", "yes, and add a cat");
    assert.match(withModel.last("m1"), /A dragon bakery floating in the clouds, plus a cat[\s\S]*May I post/);
    await withModel.chat("m1", "yes");
    assert.match(withModel.cardsBy("m1")[0].oneLine, /dragon bakery/);

    const noModel = new TestParty([MIKE, ANA]);
    await interview(noModel, "m1", "A cozy game where you grow glowing mushrooms in a cave");
    await noModel.chat("m1", "no", "A dragon bakery floating in the clouds", "yes but make it shorter");
    assert.ok(noModel.linesFor("m1").some((l) => l.includes("I used your line")));
    assert.match(noModel.last("m1"), /A dragon bakery floating in the clouds[\s\S]*May I post/);
    assert.equal(noModel.posts().length, 0);
  });

  it("undo at the consent step, then yes, posts the earlier version", async () => {
    const p = new TestParty([MIKE, ANA]);
    await interview(p, "m1", "A cozy game where you grow glowing mushrooms in a cave");
    await p.chat("m1", "call it Moon Farm", "undo", "yes");
    assert.equal(p.cardsBy("m1")[0].title, "Cozy game");
  });

  it("an edit then a yes posts the edited card", async () => {
    const p = new TestParty([MIKE, ANA]);
    await interview(p, "m1", "A cozy game where you grow glowing mushrooms in a cave");
    await p.chat("m1", "nope", "A cozy game where a sleepy dragon bakes bread at night", "yes", "yes please");
    assert.equal(p.posts().length, 1);
    assert.match(p.cardsBy("m1")[0].oneLine, /sleepy dragon/);
  });
});

describe("IP request", () => {
  it("redirects a named game to an original take and never puts it on a card", async () => {
    const p = new TestParty([MIKE, ANA]);
    await p.join("m1");
    await p.chat("m1", "Pokemon obviously", "I want to make Pokemon but with dogs");
    assert.match(p.last("m1"), /original/i);
    assert.equal(p.posts().length, 0);
    await p.chat("m1", "ok", "ok", "ok", "ok");
    const draft = p.last("m1");
    assert.match(draft, /May I post this/);
    noIp(draft);
    await p.chat("m1", "yes");
    const [card] = p.cardsBy("m1");
    noIp(`${card.title} ${card.oneLine}`);
  });

  it("drops a model card that names IP and uses the built-in one", async () => {
    const p = new TestParty([MIKE, ANA], {
      modelFor: (_id, meter) => new FakeBuddyModel(meter, { pitch: () => ({ title: "Mario Mushrooms", oneLine: "Like Super Mario but with mushrooms in caves." }) }),
    });
    await interview(p, "m1", "A cozy game where you grow glowing mushrooms in a cave");
    noIp(p.last("m1"));
    await p.chat("m1", "yes");
    noIp(p.cardsBy("m1")[0].title + p.cardsBy("m1")[0].oneLine);
  });

  it("refuses an IP idea in idle chat and drafts nothing", async () => {
    const p = new TestParty([MIKE, ANA]);
    await interview(p, "m1", "A cozy game where you grow glowing mushrooms in a cave");
    await p.chat("m1", "yes");
    await p.chat("m1", "idea: add Pikachu as a boss");
    assert.match(p.last("m1"), /original/);
    assert.doesNotMatch(p.last("m1"), /May I post/);
    await p.chat("m1", "yes");
    assert.equal(p.posts().length, 1, "only the first pitch");
  });
});

describe("reacting to a card that names IP", () => {
  it("the worry card gets an original title and can still be posted", async () => {
    const p = new TestParty([MIKE, ANA]);
    await interview(p, "m2", "A tiny racing game on a kitchen table");
    await p.chat("m2", "yes");
    p.postAs("m1", "Mario kart vibes", "Race tiny cars around a kitchen table.");
    await p.settle();
    await p.chat("m2", "I'm worried the table is too small to race on");
    noIp(p.last("m2"));
    await p.chat("m2", "yes");
    const worry = p.cardsBy("m2").find((c) => c.kind === "objection");
    assert.ok(worry, "posted");
    noIp(worry!.title);
  });
});

describe("router says up or down but adds a point", () => {
  it("the point becomes a card for consent, in a reaction and in leader-mode collect", async () => {
    const route = (req: { text: string }) => ({ intent: /hate|long/.test(req.text) ? ("down" as const) : ("up" as const), point: req.text.includes(",") ? req.text.split(",")[1].trim() : null });
    const p = new TestParty([MIKE, ANA], { modelFor: (_id, meter) => new FakeBuddyModel(meter, { route }) });
    await interview(p, "m2", "A tiny racing game on a kitchen table");
    await p.chat("m2", "yes");
    p.postAs("m1", "Sky Racers", "Race paper planes between rooftops.");
    await p.settle();
    await p.chat("m2", "so into this, add dragons");
    assert.match(p.last("m2"), /add-on[\s\S]*add dragons[\s\S]*May I post this/i);
    assert.equal(p.votes("m2").length, 0);
    await p.chat("m2", "yes");
    assert.equal(p.cardsBy("m2").at(-1)!.kind, "idea");

    const q = new TestParty([MIKE, ANA], { modelFor: (_id, meter) => new FakeBuddyModel(meter, { route }) });
    q.client("m1", { type: "set-mode", mode: "leader", leaderId: "m1" });
    await q.settle();
    await q.join("m2");
    await q.chat("m2", "racing", "hate the timer, way too long");
    assert.match(q.last("m2"), /worry[\s\S]*way too long[\s\S]*May I post this/i);
  });
});

describe("leader mode", () => {
  it("collects a non-leader's add-ons and worries as cards addressed to the leader", async () => {
    const p = new TestParty([MIKE, ANA]);
    p.client("m1", { type: "set-mode", mode: "leader", leaderId: "m1" });
    await p.settle();
    await p.join("m2");
    await p.chat("m2", "racing games");
    assert.match(p.last("m2"), /Mike is leading/);

    await p.chat("m2", "add a double jump so you can reach high shelves");
    assert.match(p.last("m2"), /for Mike/);
    assert.match(p.last("m2"), /May I post this/);
    assert.equal(p.posts().length, 0);
    await p.chat("m2", "yes");
    const [addon] = p.cardsBy("m2");
    assert.equal(addon.kind, "idea");
    assert.deepEqual(addon.links, [{ kind: "member", value: "m1" }]);
    assert.match(p.last("m2"), /Anything else for Mike/);

    // The leader pitches; Ana's buddy relays it and her worry becomes an objection card.
    await interview(p, "m1", "A cozy game where you grow glowing mushrooms in a cave");
    await p.chat("m1", "yes");
    const leaderCard = p.cardsBy("m1")[0];
    assert.ok(p.linesFor("m2").some((l) => l.includes("Mike posted")));
    await p.chat("m2", "I'm worried the cave is too dark to see anything");
    assert.match(p.last("m2"), /worry/i);
    assert.equal(p.posts("m2").length, 1, "still waiting for a yes");
    await p.chat("m2", "ok");
    const worry = p.cardsBy("m2")[1];
    assert.equal(worry.kind, "objection");
    assert.deepEqual(worry.links, [{ kind: "card", value: leaderCard.id }, { kind: "member", value: "m1" }]);

    await p.chat("m2", "no, I think the jumping should feel floatier");
    assert.match(p.last("m2"), /May I post this/, "a 'no, ...' sentence is a point, not 'that's all'");
    await p.chat("m2", "drop it");
    await p.chat("m2", "that's all");
    assert.match(p.last("m2"), /keep you posted/);
    assert.equal(p.posts("m2").length, 2);
  });

  it("the leader's own buddy runs the normal pitch interview", async () => {
    const p = new TestParty([MIKE, ANA]);
    p.client("m1", { type: "set-mode", mode: "leader", leaderId: "m1" });
    await p.settle();
    await interview(p, "m1", "A cozy game where you grow glowing mushrooms in a cave");
    assert.match(p.last("m1"), /pitch card/);
    await p.chat("m1", "yes");
    assert.equal(p.cardsBy("m1")[0].kind, "pitch");
  });
});

describe("notices", () => {
  it("explains a phase change and a failed check to everyone in plain words", async () => {
    const p = new TestParty([MIKE, ANA]);
    await p.join("m1");
    await p.join("m2");
    p.client("m1", { type: "start-phase", phase: "ideate" });
    await p.settle();
    for (const id of ["m1", "m2"]) assert.match(p.last(id), /dreaming up ideas/);
    await p.hub.onNotice(null, { level: "error", code: "gate-build-fail", text: "build gate failed: exit 1" });
    await p.settle();
    for (const id of ["m1", "m2"]) {
      assert.match(p.last(id), /didn't start up cleanly/);
      assert.doesNotMatch(p.last(id), /exit 1|gate/);
    }
  });
});
