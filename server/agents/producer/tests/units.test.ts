// Unit tests: vote settling, owner proposals, the party plan schema, model
// output checks, the Claude wrappers on a fake client, and the spend cap.
import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { DIRECTOR } from "@buildparty/protocol";
import { stylesFor } from "../../../flow/src/style.ts";
import { ArtDirector, checkOption, ClaudeArtDirectorModel, presetOption } from "../src/art-director.ts";
import { FakeArtDirectorModel } from "../src/fake.ts";
import { costOf, MODELS, SpendMeter, systemPrompt, type ParseClient } from "../src/model.ts";
import { ClaudeProducerModel, fromDraft, partyPlanSchema, proposeOwners, RULE_LANES, ruleRevision, validatePlan, type PartyPlan } from "../src/producer.ts";
import { settleVotes } from "../src/realize.ts";
import { allVote, FRIENDS, newSession, TestLink } from "./helpers.ts";

const b = (key: string) => ({ key, value: key, label: key });

describe("settleVotes", () => {
  const o = { recommended: "a", hostId: "m1" };
  it("most votes wins", () => {
    const r = settleVotes(new Map([["m1", b("a")], ["m2", b("b")], ["m3", b("b")]]), o);
    assert.equal(r.winner!.key, "b");
    assert.deepEqual(r.counts, { a: 1, b: 2 });
  });
  it("a tie with the recommended answer keeps it", () => {
    assert.equal(settleVotes(new Map([["m1", b("b")], ["m2", b("a")]]), o).winner!.key, "a");
  });
  it("other ties: leader, then host, then first voted", () => {
    const votes = new Map([["m2", b("b")], ["m3", b("c")], ["m1", b("c")], ["m4", b("b")]]);
    assert.equal(settleVotes(votes, { ...o, leaderId: "m2" }).winner!.key, "b");
    assert.equal(settleVotes(votes, o).winner!.key, "c");
    assert.equal(settleVotes(new Map([["m2", b("b")], ["m3", b("c")]]), o).winner!.key, "b");
  });
  it("no ballots, no winner", () => {
    assert.equal(settleVotes(new Map(), o).winner, undefined);
  });
});

describe("owners and plans", () => {
  const lanes = RULE_LANES.map(({ id, name, focus }) => ({ id, name, focus }));
  it("proposes owners from interests, in turns, and leaves the rest to the Director", () => {
    const owners = proposeOwners(lanes, [
      { id: "m1", name: "Mike", interest: "drawing and colour" },
      { id: "m2", name: "Ana", interest: "I write music" },
      { id: "m3", name: "Raj", interest: "" },
    ]);
    assert.equal(owners.art, "m1");
    assert.equal(owners.audio, "m2");
    assert.equal(owners.player, DIRECTOR);
    assert.equal(owners.world, DIRECTOR);
  });

  it("the party plan schema extends T-06's plan schema with lanes, laneId and revision", () => {
    const s = partyPlanSchema();
    assert.ok(s.required.includes("lanes") && s.required.includes("revision"));
    assert.ok(s.properties.tasks.items.required.includes("laneId"));
    assert.equal(s.properties.tasks.maxItems, 12, "T-06's limits still apply");
  });

  const plan: PartyPlan = {
    version: 1, game: "games/x", gameSoul: ".buildparty/GameSoul.md", styleBible: ".buildparty/style-bible.md",
    kit: { slug: "2d-platformer", policy: "vendored", setup: "cp -r a b" }, revision: 1,
    lanes: [
      { id: "player", name: "Player", focus: "The hero", ownerId: "m1" },
      { id: "world", name: "World", focus: "The level", ownerId: DIRECTOR },
      { id: "audio", name: "Audio", focus: "Sound", ownerId: DIRECTOR },
    ],
    tasks: [
      { id: "P-01", laneId: "player", title: "Start", task: "Make the kit ours with a title.", acceptance: ["Title shows"], dependsOn: [] },
      { id: "P-02", laneId: "world", title: "Level", task: "Build the one level we need.", acceptance: ["Level shows"], dependsOn: ["P-01"] },
      { id: "P-03", laneId: "audio", title: "Music", task: "Add a looping music track.", acceptance: ["Log says music started"], dependsOn: ["P-01"] },
    ],
  };

  it("validates lanes and dependencies", () => {
    assert.deepEqual(validatePlan(plan), []);
    const bad = structuredClone(plan);
    bad.tasks[1].laneId = "enemies";
    bad.tasks[2].dependsOn = ["P-09"];
    const errs = validatePlan(bad);
    assert.ok(errs.some((e) => /missing lane enemies/.test(e)));
    assert.ok(errs.some((e) => /P-09/.test(e)));
    const two = structuredClone(plan);
    two.lanes.pop();
    assert.ok(validatePlan(two).length > 0, "fewer than 3 lanes is invalid");
  });

  it("model drafts are checked: lane counts, named IP, unknown owners", () => {
    const input = { game: "games/x", soul: {} as never, style: {} as never, flowPlan: { ...plan, tasks: [] } as never, members: [{ id: "m1", name: "Mike", interest: "" }] };
    const draft = {
      lanes: plan.lanes.map((l) => ({ ...l, ownerId: l.id === "player" ? "m1" : "ghost" })),
      tasks: plan.tasks.map((t, i) => ({ laneId: t.laneId, title: t.title, task: t.task, acceptance: t.acceptance, dependsOn: i ? [1] : [] })),
    };
    const ok = fromDraft(input, draft, 1)!;
    assert.ok(ok);
    assert.equal(ok.lanes[1].ownerId, DIRECTOR);
    assert.deepEqual(ok.tasks[2].dependsOn, ["P-01"]);
    assert.equal(fromDraft(input, { ...draft, lanes: draft.lanes.slice(0, 2) }, 1), null);
    const ip = structuredClone(draft);
    ip.tasks[1].task = "Build a level just like Super Mario World 1-1.";
    assert.equal(fromDraft(input, ip, 1), null);
  });

  it("a rule revision adds the note to the lanes it names, or to every task", () => {
    const r = ruleRevision(plan, "more music");
    assert.equal(r.revision, 2);
    assert.match(r.tasks[2].task, /Group note: more music/);
    assert.doesNotMatch(r.tasks[0].task, /Group note/);
    const all = ruleRevision(plan, "make it shorter");
    assert.ok(all.tasks.every((t) => /Group note/.test(t.task)));
  });
});

describe("Art Director", () => {
  it("presets without a model, recommended first", async () => {
    const { options, frames } = await new ArtDirector().options({ pitch: "p", tone: "calm", kitLabel: "k", dim: "3d", presets: stylesFor("3d") }, "clay");
    assert.deepEqual(options.map((o) => o.id), ["s1", "s2", "s3"]);
    assert.equal(options[0].basedOn, "clay");
    assert.deepEqual(frames, [], "style frames are a stub until M3");
  });

  it("a bad model option is replaced by a preset", async () => {
    const good = { ...presetOption(stylesFor("2d")[1], ""), label: "Flat shapes in cave blues" };
    const ip = { ...good, label: "Looks exactly like Minecraft caves" };
    const wrongDim = { ...good, label: "Clay cave", basedOn: "clay" };
    assert.deepEqual(checkOption(good, "2d"), []);
    assert.ok(checkOption(ip, "2d").includes("label"));
    assert.ok(checkOption(wrongDim, "2d").includes("basedOn"));
    const art = new ArtDirector(new FakeArtDirectorModel([good, ip, wrongDim]));
    const { options } = await art.options({ pitch: "p", tone: "calm", kitLabel: "k", dim: "2d", presets: stylesFor("2d") });
    assert.equal(options[0].label, "Flat shapes in cave blues");
    assert.equal(options.length, 3);
    assert.ok(options.slice(1).every((o) => stylesFor("2d").some((p) => p.label === o.label)));
  });

  it("a friend's own words win the style vote", async () => {
    const link = new TestLink(FRIENDS);
    const { s, gameDir } = newSession(link);
    await s.start();
    while (s.current()?.question.step !== "artStyle") for (const m of FRIENDS) if (s.current()?.question.step !== "artStyle") await s.vote(m.id, "ok");
    for (const m of FRIENDS) await s.vote(m.id, "hand-drawn ink doodles");
    assert.equal(s.chosenStyle!.basedOn, "ink");
    await allVote(s, link);
    const { readFileSync } = await import("node:fs");
    assert.match(readFileSync(`${gameDir}/.buildparty/style-bible.md`, "utf8"), /hand-drawn ink doodles/);
  });
});

describe("start and votes", () => {
  it("a pitch naming someone else's game is redirected by T-06's guard", async () => {
    const link = new TestLink(FRIENDS);
    const { s } = newSession(link, { ideate: { pitch: "Basically Minecraft but with mushrooms" } });
    await s.start();
    assert.equal(s.current()?.question.step, "kit");
    await allVote(s, link);
    assert.doesNotMatch(JSON.stringify(s.soul), /minecraft/i);
  });

  it("rejects votes from strangers, bad letters, and votes with nothing open", async () => {
    const link = new TestLink(FRIENDS);
    const { s } = newSession(link);
    assert.equal((await s.vote("m1", "ok")).ok, false);
    await s.start();
    assert.equal((await s.vote("zz", "ok")).ok, false);
    assert.match((await s.vote("m1", "z")).note!, /Pick a letter/);
    await assert.rejects(s.start(), /already started/);
    assert.equal((await s.approve("m1")).ok, false, "no plan yet");
  });
});

describe("Claude wrappers", () => {
  function fakeClient(output: unknown, usage = { input_tokens: 1000, output_tokens: 500 }) {
    const bodies: any[] = [];
    const client = { parse: async (body: any) => (bodies.push(body), { parsed_output: output, usage, stop_reason: "end_turn" }) };
    return { client: client as unknown as ParseClient, bodies };
  }

  it("the Art Director calls Sonnet with the AGENT.md and the vendored skill, and meters spend", async () => {
    const meter = new SpendMeter(1);
    const { client, bodies } = fakeClient({ options: [presetOption(stylesFor("2d")[0], "")] });
    const m = new ClaudeArtDirectorModel(meter, client);
    const out = await m.styleOptions({ pitch: "p", tone: "t", kitLabel: "k", dim: "2d", presets: stylesFor("2d") });
    assert.equal(out!.length, 1);
    assert.equal(bodies[0].model, MODELS.artDirector);
    assert.match(bodies[0].system[0].text, /Art Director/);
    assert.match(bodies[0].system[0].text, /art_direction_skill/);
    assert.ok(Math.abs(meter.spentUsd - costOf(MODELS.artDirector, { input_tokens: 1000, output_tokens: 500 })) < 1e-9);
  });

  it("the Producer calls Opus, and stops at the spend cap", async () => {
    const meter = new SpendMeter(0.001);
    const { client, bodies } = fakeClient({ lanes: [], tasks: [] });
    const m = new ClaudeProducerModel(meter, client);
    await m.split({ soul: { name: "G", pitch: "p", coreLoop: "c", mechanics: [], kit: { slug: "s", label: "l" }, camera: "", controls: "", winCondition: "", audioMood: "", platforms: [] } as never, style: { look: "x" } as never, flowPlan: { tasks: [] } as never, members: [] });
    assert.equal(bodies[0].model, MODELS.producer);
    assert.ok(meter.spentUsd > 0.001);
    assert.equal(await m.split({} as never), null, "past the cap: no call");
    assert.equal(bodies.length, 1);
    assert.match(systemPrompt("producer"), /3 to 6 lanes/);
  });
});

describe("T-15b carryDirectorLines", async () => {
  const { carryDirectorLines } = await import("../src/handoff.ts");
  const { draftGameSoul } = await import("../../../flow/src/outputs.ts");
  // A real, schema-valid online party soul from T-06's own draft.
  const soul = draftGameSoul({
    version: 1, game: "games/glow-hop", current: null, stuck: false, later: [], redirects: [], history: [], party: true,
    answers: {
      pitch: "A platformer where you jump between giant mushrooms to reach the top.", genre: "platformer", coreLoop: "Run, jump, reach the flag.",
      mechanics: ["Double jump"], tone: "playful", scope: "one-sitting", kit: "mp-platformer", controls: "kit", artStyle: "pixel",
      audioMood: "chiptune", players: "online", target: "web",
    },
  } as any);
  assert.ok(soul.playerCount.max > 1, "fixture is an online game");
  it("keeps a clean Director win condition, and not-this only for the same play mode", () => {
    const out = carryDirectorLines(soul, { pitch: "x", winCondition: "Light every lantern.", notThis: "Not a combat game.", online: false });
    assert.equal(out.winCondition, "Light every lantern.");
    assert.equal(out.notThis, soul.notThis, "solo not-this is not carried into an online game");
  });
  it("carries an online not-this line that names what the game leaves out (no scope check on not-this)", () => {
    const line = "Not an open-world RPG or an MMO: one shared level, one sitting.";
    assert.equal(carryDirectorLines(soul, { pitch: "x", notThis: line, online: true }).notThis, line);
  });
  it("refuses lines that fail the guardrails (named IP, scope creep, too short or long)", () => {
    for (const bad of ["Beat Mario to the flag.", "Clear all 100 levels.", "Win", "x".repeat(201)]) {
      assert.equal(carryDirectorLines(soul, { pitch: "x", winCondition: bad }).winCondition, soul.winCondition, bad);
    }
  });
});
