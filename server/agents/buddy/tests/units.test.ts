// Consent reading, plain-word notices, memory, spend caps, the Claude model
// wrapper (with a fake client) and the T-10 PartyLink adapter.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { addCard, vote, type ActionResult } from "@buildparty/board";
import { checkCard, fallbackPitch } from "../src/buddy.ts";
import { explainEvent, explainNotice } from "../src/explain.ts";
import { FakeBuddyModel } from "../src/fake.ts";
import { BuddyHub } from "../src/hub.ts";
import { InMemoryStore, addTurn, newRecord } from "../src/memory.ts";
import { ClaudeBuddyModel, MODELS, SpendMeter, costOf, type BuddyClient } from "../src/model.ts";
import type { PartyLink } from "../src/types.ts";
import { guessIntent, isDone, isDrop, isUndo, mentionsChange, quickReaction, readConsent, renameOf } from "../src/words.ts";
import { TestParty, must } from "./helpers.ts";

describe("consent", () => {
  it("only a clear yes is a yes", () => {
    for (const y of ["yes", "Yes!", "yep", "sure", "ok", "Okay.", "go ahead", "post it", "yes please", "sounds good", "do it", "ok post it", "please do", "yes 🎉"]) {
      assert.equal(readConsent(y), "yes", y);
    }
    for (const n of ["no", "nope", "not yet", "wait", "yes but change the title", "ok but shorter", "sure, don't post yet", "don't", "hold on", "yes, no wait"]) {
      assert.equal(readConsent(n), "no", n);
    }
    for (const u of ["", "hmm", "maybe", "what?", "🤔", "the title is fun"]) assert.equal(readConsent(u), "unclear", u);
    // Hedges, questions and extra content are never a yes (review of PR 15).
    for (const t of [
      "ok, just make the title shorter", "sounds good except the title", "yes if it stays short", "okay so what happens next?",
      "sure, what's a pitch card?", "please explain", "great question, what is the board", "yes?", "ok?", "post it later",
      "yes and also add a dragon", "sure thing but later", "k whatever",
    ]) assert.notEqual(readConsent(t), "yes", t);
  });

  it("quick reactions and model-free intents", () => {
    assert.equal(quickReaction("love it!"), "up");
    assert.equal(quickReaction("+1"), "up");
    assert.equal(quickReaction("not for me"), "down");
    assert.equal(quickReaction("I don't like it"), "down");
    assert.ok(mentionsChange("yes and add dragons") && mentionsChange("love it, but make it about cats") && mentionsChange("make it about dragons"));
    for (const t of ["change nothing, post it", "don't change anything", "no changes", "yes please", "yes, add it to the board please", "add it to the board", "yes add it", "sure, make it so", "ok, remove nothing", "I wouldn't change a thing"]) assert.ok(!mentionsChange(t), t);
    assert.equal(quickReaction("idk"), "skip");
    assert.equal(quickReaction("hmm not sure"), "skip");
    assert.equal(quickReaction("you nailed it buddy"), "up");
    assert.equal(quickReaction("fun but too hard"), null);
    for (const t of ["love it, add dragons", "cool idea, needs more enemies", "great if it were shorter"]) assert.equal(quickReaction(t), null, t);
    assert.equal(quickReaction("I'm worried it is too hard"), null);
    assert.equal(guessIntent("I'm worried it is too hard", "reaction"), "objection");
    assert.equal(guessIntent("add a double jump", "collect"), "addon");
    assert.equal(guessIntent("what's happening?", "idle"), "status");
    assert.equal(guessIntent("what if the cave floods", "idle"), "idea");
    assert.equal(guessIntent("lol", "idle"), "smalltalk");
  });
});

describe("keep, drop, undo, rename, done", () => {
  it("whole-message phrases only", () => {
    assert.ok(isDrop("drop it") && isDrop("forget it please") && !isDrop("leave it as is") && !isDrop("nevermind, it's fine"));
    assert.ok(isUndo("undo") && isUndo("no, go back") && isUndo("use the old one") && isUndo("the original") && !isUndo("go back to the cave level"));
    assert.ok(isDone("that's all") && isDone("no thanks") && !isDone("no, the jump should be floatier") && !isDone("nothing too scary please, kids will play") && isDone("no worries"));
    assert.equal(renameOf("call it Moon Farm, yes"), "Moon Farm");
    assert.equal(renameOf("change the title to Spore Song"), "Spore Song");
    for (const t of ["call it a night", "call it quits", "call it a day", "rename it to", "name it better", "make the title shorter", "call it something cooler"]) assert.equal(renameOf(t), null, t);
  });
});

describe("cards", () => {
  it("model cards must fit the Board and the guardrails", () => {
    assert.deepEqual(checkCard({ title: "Spore Garden", oneLine: "Grow glowing mushrooms to light a cave." }), { title: "Spore Garden", oneLine: "Grow glowing mushrooms to light a cave." });
    assert.equal(checkCard({ title: "Zelda but cozy", oneLine: "Explore rooms and find a tool." }), null);
    assert.equal(checkCard({ title: "Big", oneLine: "An open world MMO with crafting and skill trees." }), null);
    assert.equal(checkCard({ title: "x".repeat(61), oneLine: "Grow glowing mushrooms to light a cave." }), null);
    assert.equal(checkCard(null), null);
  });

  it("built-in title and edits", () => {
    assert.equal(fallbackPitch({ pitch: "A cozy game where you grow glowing mushrooms", coreLoop: "" }).title, "Cozy game");
  });
});

describe("plain words", () => {
  it("explains phases, failures and error codes without jargon", () => {
    assert.match(explainEvent({ type: "phase-started", phase: "implement", previous: "realize" })!, /building the game/);
    assert.match(explainEvent({ type: "task-status", taskId: "t1", status: "failed", previous: "review" }, () => "Player can jump")!, /"Player can jump".*fixing it/);
    assert.equal(explainEvent({ type: "vote-changed", cardId: "c1", memberId: "m1", value: 1, previous: 0 }), null);
    assert.match(explainNotice({ code: "gate-reviewer-fail", text: "reviewer: fail" }), /reviewer said/);
    assert.match(explainNotice({ code: "lane-taken", text: "lane-taken" }), /Someone else/);
    assert.equal(explainNotice({ code: "x-unknown", text: "Server is restarting." }), "Server is restarting.");
  });
});

describe("memory", () => {
  it("keeps the last N turns", () => {
    const r = newRecord("m1");
    for (let i = 0; i < 20; i++) addTurn(r, { who: "friend", text: `t${i}` }, 5);
    assert.deepEqual(r.turns.map((t) => t.text), ["t15", "t16", "t17", "t18", "t19"]);
  });

  it("survives a restart: a new hub on the same store carries on the interview", async () => {
    const store = new InMemoryStore();
    const p = new TestParty([{ id: "m1", name: "Mike" }, { id: "m2", name: "Ana" }], { store });
    await p.join("m1");
    await p.chat("m1", "racing games", "A cozy game where you grow glowing mushrooms in a cave");
    const saved = await store.load("m1");
    assert.equal(saved!.data.stage, "interview");
    assert.ok(saved!.summary.some((s) => s.startsWith("Warm-up answer")));

    // "Restart": a fresh hub over the same store and Board.
    p.hub = new BuddyHub({ port: p, store });
    await p.chat("m1", "ok", "ok", "ok");
    assert.match(p.last("m1"), /May I post this/);
    await p.join("m1");
    assert.match(p.linesFor("m1").at(-2)!, /Welcome back/);
    assert.match(p.last("m1"), /May I post this/, "a rejoin re-asks the pending consent, it does not post");
    assert.equal(p.posts().length, 0);
  });
});

describe("spend cap", () => {
  it("stops model calls at the cap and keeps working on built-in wording", async () => {
    const models: FakeBuddyModel[] = [];
    const p = new TestParty([{ id: "m1", name: "Mike" }, { id: "m2", name: "Ana" }], {
      capUsd: 0.05,
      modelFor: (_id, meter) => (models.push(new FakeBuddyModel(meter, { costUsd: 0.02 })), models.at(-1)),
    });
    await p.join("m1");
    await p.chat("m1", "racing games", "A cozy game where you grow glowing mushrooms in a cave", "ok", "ok", "ok");
    const m = models[0];
    assert.ok(m.calls.length <= 3, `at most 3 model calls under a $0.05 cap at $0.02 each, got ${m.calls.length}`);
    assert.ok(p.hub.spent("m1") >= 0.05);
    assert.match(p.last("m1"), /May I post this/);
    await p.chat("m1", "yes");
    assert.equal(p.posts("m1").length, 1);
  });

  it("derives each friend's cap from the host's party budget, with a floor (T-15)", async () => {
    const { buddyCapUsd, BUDDY_FLOOR_USD } = await import("../src/hub.ts");
    assert.equal(buddyCapUsd(20, 2), 2.5, "25% of $20 over 2 friends");
    assert.equal(buddyCapUsd(20, 4), 1.25, "a new friend lowers everyone's cap");
    assert.equal(buddyCapUsd(1, 6), BUDDY_FLOOR_USD, "never under the floor");
    assert.equal(buddyCapUsd(0, 1), BUDDY_FLOOR_USD);
    assert.equal(buddyCapUsd(-5, 0), BUDDY_FLOOR_USD);
    // The hub reads the Board: TestParty's budget is $5, 2 members: 5 * 0.25 / 2 = 0.625, 0.62 in whole cents (rounded down).
    const meters: SpendMeter[] = [];
    const p = new TestParty([{ id: "m1", name: "Mike" }, { id: "m2", name: "Ana" }], {
      modelFor: (_id, meter) => (meters.push(meter), new FakeBuddyModel(meter)),
    });
    await p.join("m1");
    assert.equal(p.hub.capFor(), 0.62);
    assert.equal(meters[0].capUsd, 0.62, "the meter carries the budget-derived cap");
    const fixed = new TestParty([{ id: "m1", name: "Mike" }], { capUsd: 0.05 });
    assert.equal(fixed.hub.capFor(), 0.05, "a fixed cap still wins");
  });

  it("prices usage per model", () => {
    assert.equal(costOf(MODELS.small, { input_tokens: 1_000_000, output_tokens: 1_000_000 }), 0.6);
    assert.equal(costOf(MODELS.writer, { input_tokens: 1_000_000, output_tokens: 0 }), 2);
    assert.ok(Math.abs(costOf(MODELS.writer, { cache_read_input_tokens: 1_000_000 }) - 0.2) < 1e-9);
  });
});

describe("ClaudeBuddyModel (fake client)", () => {
  function fakeClient(log: { model: string; kind: string }[]): BuddyClient {
    const usage = { input_tokens: 1000, output_tokens: 100, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
    return {
      create: (async (body: { model: string }) => {
        log.push({ model: body.model, kind: "create" });
        return { stop_reason: "end_turn", usage, content: [{ type: "text", text: "Hey Mike! What game made you grin lately?" }] };
      }) as unknown as BuddyClient["create"],
      parse: (async (body: { model: string; output_config?: { format?: unknown } }) => {
        log.push({ model: body.model, kind: "parse" });
        const isPitch = body.model === MODELS.writer && JSON.stringify(body).includes("pitch card");
        const parsed = isPitch
          ? { title: "Spore Garden", oneLine: "Grow glowing mushrooms to light up a sleepy cave." }
          : body.model === MODELS.small
            ? { intent: "objection", point: "The cave may be too dark to see." }
            : { text: "Which genre fits your mushroom cave best?", why: "It picks the kit.", recommended: null, mechanics: null };
        return { stop_reason: "end_turn", usage, parsed_output: parsed, content: [] };
      }) as unknown as BuddyClient["parse"],
    };
  }

  it("uses Haiku for small talk and routing, Sonnet for questions and the pitch, and meters spend", async () => {
    const log: { model: string; kind: string }[] = [];
    const meter = new SpendMeter(1);
    const m = new ClaudeBuddyModel(meter, fakeClient(log));
    const ctx = { buddyName: "Spark", friendName: "Mike", summary: [], turns: [] };
    assert.match((await m.chat({ ...ctx, purpose: "greet", draft: "Hi" }))!, /Mike/);
    assert.equal((await m.route({ ...ctx, text: "too dark", situation: "reaction" }))!.intent, "objection");
    assert.equal((await m.writePitch({ pitch: "mushrooms", genre: "Puzzle", coreLoop: "grow", mechanics: [] }))!.title, "Spore Garden");
    const q = await m.flowModel()!.refineQuestion({ step: "genre", phase: "ideate", base: { step: "genre", phase: "ideate", number: 2, total: 12, text: "Which genre?", recommended: "puzzle", why: "x", allowFree: true }, answers: {} });
    assert.match(q!.text!, /mushroom/);
    assert.deepEqual(log.map((l) => l.model), [MODELS.small, MODELS.small, MODELS.writer, MODELS.writer]);
    assert.ok(meter.spentUsd > 0);

    // Over the cap: no more calls.
    meter.capUsd = meter.spentUsd;
    assert.equal(await m.chat({ ...ctx, purpose: "greet", draft: "Hi" }), null);
    assert.equal(m.flowModel(), undefined);
    assert.equal(log.length, 4);
  });

  it("keeps AGENT.md as the system prompt", async () => {
    let system = "";
    const client = {
      create: (async (body: { system: { text: string }[] }) => {
        system = body.system[0].text;
        return { stop_reason: "end_turn", usage: {}, content: [{ type: "text", text: "hi" }] };
      }) as unknown as BuddyClient["create"],
      parse: (async () => ({})) as unknown as BuddyClient["parse"],
    };
    await new ClaudeBuddyModel(new SpendMeter(1), client).chat({ buddyName: "b", friendName: "f", summary: [], turns: [], purpose: "greet", draft: "hi" });
    assert.match(system, /May I\.\.\.\?/);
    assert.match(system, /Originals only/);
    assert.ok(!/Content level:/.test(system), "no level line unless the party has one");
  });

  it("T-31: follows the party's content level, read at each call", async () => {
    const systems: string[] = [];
    const client = {
      create: (async (body: { system: { text: string }[] }) => {
        systems.push(body.system[0].text);
        return { stop_reason: "end_turn", usage: {}, content: [{ type: "text", text: "hi" }] };
      }) as unknown as BuddyClient["create"],
      parse: (async () => ({})) as unknown as BuddyClient["parse"],
    };
    let level: "everyone" | "teen" | "mature" = "everyone";
    const m = new ClaudeBuddyModel(new SpendMeter(1), client, { contentLevel: () => level });
    const ctx = { buddyName: "b", friendName: "f", summary: [], turns: [], purpose: "greet" as const, draft: "hi" };
    await m.chat(ctx);
    level = "mature";
    await m.chat(ctx);
    assert.match(systems[0]!, /Content level: Everyone\. .*no blood, no swearing/);
    assert.match(systems[1]!, /Content level: Mature\./);
    for (const s of systems) assert.match(s, /Never, at any level: sexual content involving minors/);
  });
});

describe("hub start-up", () => {
  it("a call before attach() fails, and the buddy works once the link is attached", async () => {
    const helper = new TestParty([{ id: "m1", name: "Mike" }, { id: "m2", name: "Ana" }]);
    const hub = new BuddyHub();
    await assert.rejects(hub.onMemberJoined("m1"), /attach/);
    const said: string[] = [];
    hub.attach({ partyId: "p1", board: () => helper.board, say: (_id, t) => void said.push(t), act: () => ({ ok: false, error: { code: "not-allowed", message: "x" } }) });
    await hub.onMemberJoined("m1");
    assert.match(said[0], /Mike/);
  });
});

describe("T-10 PartyLink", () => {
  it("attach(link) runs buddy actions through link.act and speech through link.say", async () => {
    const helper = new TestParty([{ id: "m1", name: "Mike" }, { id: "m2", name: "Ana" }]);
    let board = helper.board;
    const said: string[] = [];
    const acts: string[] = [];
    const link: PartyLink = {
      partyId: "p1",
      board: () => structuredClone(board),
      say: (_id, text) => void said.push(text),
      act: (action, input) => {
        acts.push(action);
        const r: ActionResult = action === "addCard" ? addCard(board, input as never) : vote(board, input as never);
        if (r.ok) board = must(r).state;
        return r;
      },
    };
    const hub = new BuddyHub();
    hub.attach(link);
    await hub.onMemberJoined("m1");
    for (const t of ["racing", "A cozy game where you grow glowing mushrooms in a cave", "ok", "ok", "ok"]) await hub.onChat("m1", t);
    assert.deepEqual(acts, []);
    await hub.onChat("m1", "yes");
    assert.deepEqual(acts, ["addCard"]);
    assert.equal(board.cards.length, 1);
    assert.match(said[0], /Mike/);
    await hub.close();
  });
});

describe("drafts saved before protocol 2 (T-15)", () => {
  it("keep their card and leader tags as typed links", async () => {
    const { draftLinks } = await import("../src/buddy.ts");
    assert.deepEqual(draftLinks({ refs: ["card:c3", "to:m1", "junk"] }), [{ kind: "card", value: "c3" }, { kind: "member", value: "m1" }]);
    assert.deepEqual(draftLinks({ links: [{ kind: "card", value: "c9" }], refs: ["to:m1"] }), [{ kind: "card", value: "c9" }]);
    assert.deepEqual(draftLinks({}), []);
  });
});
