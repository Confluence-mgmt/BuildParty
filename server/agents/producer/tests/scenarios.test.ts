// T-14 acceptance: mocked realize-together scenarios on the real Board logic.
// Each ends with style-bible.md, lanes with owners, an approved plan.json and
// harness runs queued with status lines.
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { DIRECTOR } from "@buildparty/protocol";
import { FakeArtDirectorModel, FakeProducerModel } from "../src/fake.ts";
import type { StyleOption } from "../src/art-director.ts";
import { REALIZE_STEPS, RealizeSession } from "../src/realize.ts";
import { allVote, assertEnd, FRIENDS, IDEA, newSession, TestLink } from "./helpers.ts";

const STYLES: Omit<StyleOption, "id">[] = [
  {
    label: "Glowing pixel caves, deep blues with bright fungus",
    basedOn: "pixel",
    look: "Glowing pixel caves",
    palette: [{ hex: "#0B1026", role: "cave dark" }, { hex: "#7CF5C8", role: "mushroom glow" }, { hex: "#F2F2F2", role: "text" }],
    shapes: ["16x16 tiles", "Round mushroom caps"],
    references: ["Night aquariums", "Bioluminescent bays"],
    do: ["Make light the brightest thing"],
    dont: ["No gradients"],
  },
  {
    label: "Soft ink sketches on cave paper, one green accent",
    basedOn: "ink",
    look: "Ink sketches with a green glow",
    palette: [{ hex: "#EDE3CF", role: "paper" }, { hex: "#1C1C1C", role: "ink" }, { hex: "#39D98A", role: "glow accent" }],
    shapes: ["Wobbly outlines", "Hatched rock walls"],
    references: ["Field sketchbooks", "Cave survey maps"],
    do: ["Only the glow gets colour"],
    dont: ["No full-colour fills"],
  },
  {
    label: "Flat paper cut-out cave with bold outlines",
    basedOn: "flat",
    look: "Flat cut-out cave",
    palette: [{ hex: "#2B2D42", role: "outlines" }, { hex: "#8D99AE", role: "rock" }, { hex: "#FFB703", role: "player" }],
    shapes: ["Rounded rectangles", "3px outline"],
    references: ["Paper theatre", "Shadow puppets"],
    do: ["One outline weight"],
    dont: ["No textures"],
  },
];

const plan2Lanes = (s: { plan?: { lanes: { id: string }[] } }) => s.plan!.lanes.map((l) => l.id);

describe("realize together scenarios", () => {
  it("everyone accepts the defaults", async () => {
    const link = new TestLink(FRIENDS);
    const { s, gameDir, runner } = newSession(link);
    await s.start();
    assert.equal(s.current()?.question.step, "kit");
    assert.match(link.last("m2"), /Quick group vote/);
    await allVote(s, link, "ok");
    const answers = s.events.filter((e) => e.type === "answer");
    assert.deepEqual(answers.map((e) => e.type === "answer" && e.step), REALIZE_STEPS);
    assert.ok(answers.every((e) => e.type === "answer" && e.how === "votes"));
    assert.equal(s.stage, "approval");
    assert.equal(link.state.party.planApproved, false, "nothing approved yet");
    await assert.rejects(s.build(), /approve/);
    assert.equal(runner.calls.length, 0, "nothing builds before approval");

    // Majority of 3: one yes is not enough, two is.
    await s.approve("m2");
    assert.equal(link.state.party.planApproved, false);
    await s.approve("m3");
    const plan = assertEnd(link, s, gameDir);
    assert.equal(plan.revision, 1);
    assert.equal(plan.game, "games/glow-caves");
    const soul = readFileSync(join(gameDir, ".buildparty/GameSoul.md"), "utf8");
    assert.match(soul, /glowing mushrooms/);

    await s.build();
    assert.equal(runner.calls.length, plan.tasks.length);
    assert.deepEqual(runner.calls.map((c) => c.taskId), plan.tasks.map((t) => t.id), "one run per task, in plan order");
    assert.ok(link.state.tasks.every((t) => t.status === "done"));
    assert.ok(link.state.status.some((l) => /done/.test(l.text)));
  });

  it("T-94: a first playable version fires after the first tasks, while the rest keeps building", async () => {
    const link = new TestLink(FRIENDS);
    const { s, runner } = newSession(link);
    await s.start();
    await allVote(s, link, "ok");
    await s.approve("m2");
    await s.approve("m3");
    const total = s.plan!.tasks.length;
    assert.ok(total > 2, "the plan has more than two tasks");
    let callsAtPlayable = -1;
    await s.build({ after: 2, onPlayable: () => (callsAtPlayable = runner.calls.length) });
    assert.equal(callsAtPlayable, 2, "playable right after the second task, not at the end");
    assert.equal(runner.calls.length, total, "the rest of the plan still built");
  });

  it("T-94: after the first version, the rest of the plan waits while a friend's ask is building", async () => {
    const link = new TestLink(FRIENDS);
    const { s, runner } = newSession(link);
    await s.start();
    await allVote(s, link, "ok");
    await s.approve("m2");
    await s.approve("m3");
    const total = s.plan!.tasks.length;
    const poll = RealizeSession.YIELD_POLL_MS;
    RealizeSession.YIELD_POLL_MS = 5;
    try {
      let friendBusy = false;
      let callsWhileBusy = -1;
      await s.build({
        after: 2,
        onPlayable: () => {
          friendBusy = true; // a friend's request starts right after the first version is out
          setTimeout(() => ((callsWhileBusy = runner.calls.length), (friendBusy = false)), 60);
        },
        yieldWhile: () => friendBusy,
      });
      assert.equal(callsWhileBusy, 2, "no plan task started while the friend's ask was building");
      assert.equal(runner.calls.length, total, "the rest of the plan built afterwards");
    } finally {
      RealizeSession.YIELD_POLL_MS = poll;
    }
  });

  it("a timeout takes the default, and the host can lock an answer", async () => {
    const link = new TestLink(FRIENDS);
    const { s, gameDir, clock } = newSession(link);
    await s.start();
    await s.vote("m2", "b"); // only one vote on the kit
    await s.tick();
    assert.equal(s.current()?.question.step, "kit", "not settled before the deadline");
    clock.advance(31_000);
    await s.tick();
    const kit = s.events.find((e) => e.type === "answer" && e.step === "kit");
    assert.ok(kit && kit.type === "answer" && kit.how === "timeout");
    assert.equal(kit.counts[kit.value], kit.value === s.events.find((e) => e.type === "question")!.recommended ? 2 : 1);
    assert.deepEqual(kit.defaulted, ["m1", "m3"], "UI-10: the answer names who didn't vote, for the reveal");

    assert.equal((await s.lock("m2", "a")).ok, false, "a friend cannot lock");
    assert.equal((await s.lock("m1", "ok")).ok, true);
    const controls = s.events.find((e) => e.type === "answer" && e.step === "controls");
    assert.ok(controls && controls.type === "answer" && controls.how === "lock");
    await allVote(s, link, "ok");
    for (const m of ["m1", "m2"]) await s.approve(m);
    assertEnd(link, s, gameDir);
  });

  it("a split vote on style: ties go to the host in everyone mode, to the leader in leader mode", async () => {
    for (const [mode, leaderId, want] of [["everyone", undefined, 1], ["leader", "m3", 2]] as const) {
      const four = [...FRIENDS, { id: "m4", name: "Lou" }];
      const link = new TestLink(four, mode, leaderId);
      const art = new FakeArtDirectorModel(STYLES);
      const { s, gameDir } = newSession(link, { artDirector: art });
      await s.start();
      while (s.current()?.question.step !== "artStyle") for (const m of four) if (s.current()?.question.step !== "artStyle") await s.vote(m.id, "ok");
      assert.deepEqual(s.current()!.options.map((o) => o.label), STYLES.map((x) => x.label));
      assert.equal(art.requests[0].dim, "2d");
      await s.vote("m1", "b");
      await s.vote("m2", "b");
      await s.vote("m3", "c");
      await s.vote("m4", "c");
      const ans = s.events.find((e) => e.type === "answer" && e.step === "artStyle");
      assert.ok(ans && ans.type === "answer");
      assert.deepEqual(ans.counts, { s2: 2, s3: 2 });
      assert.equal(ans.value, `s${want + 1}`, `${mode}: tie broken by ${mode === "leader" ? "the leader" : "the host"}`);
      await allVote(s, link, "ok");
      const bible = readFileSync(join(gameDir, ".buildparty/style-bible.md"), "utf8");
      assert.match(bible, new RegExp(STYLES[want].look));
      assert.match(bible, new RegExp(STYLES[want].palette[0].hex));
      assert.match(readFileSync(join(gameDir, ".buildparty/GameSoul.md"), "utf8"), new RegExp(STYLES[want].label));
      await s.approve(mode === "leader" ? "m3" : "m1");
      if (mode === "everyone") {
        assert.equal(link.state.party.planApproved, false, "the host alone is not a majority of 4");
        await s.approve("m2");
        await s.approve("m4");
      }
      assertEnd(link, s, gameDir);
    }
  });

  it("two friends claim the same lane", async () => {
    const link = new TestLink(FRIENDS);
    const { s, gameDir } = newSession(link, { interests: { m1: "I love drawing pixel art", m2: "music and sound", m3: "" } });
    await s.start();
    await allVote(s, link, "ok");
    assert.equal(link.owner("art"), "m1", "proposed from Mike's interest");
    assert.equal(link.owner("audio"), "m2", "proposed from Ana's interest");
    assert.match(link.linesFor("m1").join("\n"), /suggested you own: Art and UI/);

    const r = s.claim("m3", "art");
    assert.equal(r.ok, false);
    assert.equal(!r.ok && r.error.code, "lane-taken");
    assert.equal(link.owner("art"), "m1", "the owner keeps it");
    assert.ok(s.events.some((e) => e.type === "lane-conflict" && e.memberId === "m3" && e.ownerId === "m1"));
    assert.match(link.last("m3"), /Mike already owns Art and UI/);

    assert.equal(s.release("m1", "art").ok, true);
    assert.equal(s.claim("m3", "art").ok, true);
    assert.equal(s.claim("m1", "art").ok, false, "now Raj's");
    assert.equal(s.claim("m1", "world").ok, true);
    await s.approve("m1");
    await s.approve("m3");
    const plan = assertEnd(link, s, gameDir);
    assert.equal(plan.lanes.find((l) => l.id === "art")!.ownerId, "m3");
    assert.equal(plan.lanes.find((l) => l.id === "world")!.ownerId, "m1");
  });

  it("a friend leaves while owning a lane (and in the middle of a vote)", async () => {
    const link = new TestLink(FRIENDS);
    const { s, gameDir } = newSession(link, { interests: { m2: "sound effects and music", m3: "levels" } });
    await s.start();
    await s.vote("m1", "ok");
    await s.vote("m2", "ok");
    link.must("leave", { memberId: "m3" });
    await s.onMemberLeft("m3", []);
    assert.equal(s.current()?.question.step, "controls", "the vote settled without Raj");
    await allVote(s, link, "ok");
    assert.equal(link.owner("audio"), "m2");

    const events = link.must("leave", { memberId: "m2" });
    const left = events.find((e) => e.type === "member-left");
    assert.ok(left && left.type === "member-left");
    await s.onMemberLeft("m2", left.lanesToDirector);
    assert.equal(link.owner("audio"), DIRECTOR);
    assert.ok(s.events.some((e) => e.type === "lane-orphaned" && e.laneIds.includes("audio")));
    assert.match(link.last("m1"), /Audio went back to the Director/);
    await s.approve("m1");
    const plan = assertEnd(link, s, gameDir);
    assert.equal(plan.lanes.find((l) => l.id === "audio")!.ownerId, DIRECTOR);
  });

  it("the plan is rejected, revised, then approved", async () => {
    const producer = new FakeProducerModel([
      null, // first plan: the rule-based split
      {
        lanes: [
          { id: "player", name: "Player and controls", focus: "The gardener and how it moves", ownerId: "m1" },
          { id: "world", name: "Caves", focus: "Three small caves to light up", ownerId: "m2" },
          { id: "art", name: "Glow and look", focus: "The style bible on every screen", ownerId: "nobody" },
        ],
        tasks: [
          { laneId: "player", title: "Make the kit yours", task: "Turn the starter kit into Glow Caves with the title on the first screen.", acceptance: ["The first screen shows the title"], dependsOn: [] },
          { laneId: "world", title: "Three caves", task: "Build three small caves the player walks through in order.", acceptance: ["A screenshot shows the second cave"], dependsOn: [1] },
          { laneId: "art", title: "Glow pass", task: "Apply the style bible palette to the caves and mushrooms.", acceptance: ["The main screen uses the style bible palette"], dependsOn: [1] },
          { laneId: "world", title: "Win screen", task: "Lighting every cave shows a win screen with a restart prompt.", acceptance: ["Reaching the goal shows a win screen"], dependsOn: [2, 3] },
        ],
      },
    ]);
    const link = new TestLink(FRIENDS);
    const { s, gameDir } = newSession(link, { producer });
    await s.start();
    await allVote(s, link, "ok");
    const first = s.plan!;
    assert.equal(first.revision, 1);

    const worry = await s.reject("m3", "no music please");
    assert.equal(worry.note, "Your worry went to the host.");
    assert.match(link.last("m1"), /Raj has a worry about the plan: no music please/);
    assert.equal(s.plan!.revision, 1, "one friend's worry does not send it back");

    assert.equal(s.claim("m3", "audio").ok, true);
    await s.reject("m1", "skip audio, we want more caves");
    assert.equal(link.owner("audio"), "m3", "a claimed lane keeps its owner on the Board across a revision, even one the new plan drops");
    assert.ok(s.events.some((e) => e.type === "plan-rejected" && e.revision === 1 && /more caves/.test(e.reason)));
    assert.equal(producer.requests.length, 2);
    assert.match(producer.requests[1].rejected!.reason, /more caves/);
    const second = s.plan!;
    assert.equal(second.revision, 2);
    // T-96: the draft has no core loop, so the starter plan's "Core loop" comes back as task 2 (first playable after 3).
    assert.equal(second.tasks.length, 5);
    assert.equal(second.tasks[1].title, "Core loop");
    assert.ok(link.state.tasks.filter((t) => !t.id.startsWith("r2-")).every((t) => t.status === "failed"), "revision 1 tasks retired");
    assert.ok(link.state.tasks.filter((t) => t.id.startsWith("r2-")).every((t) => t.status === "todo"));
    assert.equal(link.state.party.planApproved, false);
    assert.equal(link.owner("player"), "m1", "the Producer's proposed owner is claimed");
    assert.equal(link.owner("art"), DIRECTOR, "an unknown proposed owner leaves the lane with the Director");

    assert.equal(plan2Lanes(s).includes("audio"), false, "revision 2 has no audio lane");
    await s.approve("m1");
    await s.approve("m2");
    const plan = assertEnd(link, s, gameDir);
    assert.equal(plan.revision, 2);
    const queued = s.events.find((e) => e.type === "queued");
    assert.ok(queued && queued.type === "queued" && queued.taskIds.every((id) => id.startsWith("r2-")));
    await s.build();
    assert.ok(link.state.tasks.filter((t) => t.id.startsWith("r2-")).every((t) => t.status === "done"));
  });

  it("a plan rejected without a model keeps the lanes and adds the group's note", async () => {
    const link = new TestLink(FRIENDS, "leader", "m2");
    const { s, gameDir } = newSession(link);
    await s.start();
    await allVote(s, link, "ok");
    await s.reject("m2", "the music should be quieter");
    const plan = s.plan!;
    assert.equal(plan.revision, 2);
    assert.match(plan.tasks.find((t) => t.laneId === "audio")!.task, /Group note: the music should be quieter/);
    assert.doesNotMatch(plan.tasks.find((t) => t.laneId === "player")!.task, /Group note/);
    await s.approve("m2");
    assertEnd(link, s, gameDir);
  });

  it("T-15b: the Director's win condition and not-this line survive realize (not regenerated)", async () => {
    const win = "Light every lantern in the cave before the last firefly falls asleep.";
    const not = "Not a combat game: no enemies, nobody loses, one cozy cave.";
    const souls: string[] = [];
    for (const online of [true, false]) {
      const link = new TestLink(FRIENDS);
      const { s, gameDir } = newSession(link, { ideate: { ...IDEA, winCondition: win, notThis: not, online } });
      await s.start();
      await allVote(s, link, "ok");
      await s.approve("m2");
      await s.approve("m3");
      assertEnd(link, s, gameDir);
      const soul = readFileSync(join(gameDir, ".buildparty/GameSoul.md"), "utf8");
      assert.match(soul, new RegExp(`\\*\\*Win condition:\\*\\* ${win}`), "the Director's win condition is kept");
      const plan = readFileSync(join(gameDir, ".buildparty/plan.json"), "utf8");
      assert.ok(plan.includes(win), "the build plan's win-screen task uses it too");
      souls.push(soul);
    }
    // "Not this" depends on solo or online play, which realize may change: kept only when realize agrees.
    const kept = souls.filter((m) => m.includes(`**Not this:** ${not}`));
    assert.equal(kept.length, 1, "the not-this line is kept exactly when the player mode still matches");
  });
});
