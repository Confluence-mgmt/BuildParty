// Spec "Edge cases" (T-32b) the buddy handles, one scenario per row, mocked
// models (none: the built-in wording): a friend joins mid-session, scope
// creep, copying a named game, a change that breaks the game, and kids or
// mixed ages. Test names start with the spec row they cover.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addCard, approvePlan, claimLane, join as boardJoin, proposeTasks, setTaskStatus, startPhase } from "@buildparty/board";
import { must, TestParty } from "./helpers.ts";
import { catchUp, CATCHUP_MAX_WORDS, isMidSession } from "../src/catchup.ts";
import { chatAsks, partyActions } from "../src/asks.ts";
import { explainEvent } from "../src/explain.ts";
import { ClaudeBuddyModel, SpendMeter } from "../src/model.ts";
import { scopeLog } from "../../producer/src/scope.ts";
import { budgets } from "../../../budget/src/registry.ts";
import { levelRule } from "../../../safety/src/levels.ts";

/** Ana (host) and Ben built a game; it is being built now. */
function underway(): TestParty {
  const p = new TestParty([
    { id: "m-ana", name: "Ana" },
    { id: "m-ben", name: "Ben" },
  ]);
  let s = p.board;
  s = must(addCard(s, { authorId: "m-ana", kind: "pitch", title: "Glow garden", oneLine: "Grow glowing mushrooms at night before the sun comes up" })).state;
  s = must(startPhase(s, { actorId: "m-ana", phase: "ideate" })).state;
  s = must(startPhase(s, { actorId: "m-ana", phase: "realize" })).state;
  s = must(
    proposeTasks(s, {
      lanes: [
        { id: "lane-world", name: "World" },
        { id: "lane-audio", name: "Audio" },
        { id: "lane-ui", name: "UI" },
      ],
      tasks: [
        { id: "P-01", laneId: "lane-world", title: "Mushroom beds", acceptance: ["beds glow"], agent: "worker" },
        { id: "P-02", laneId: "lane-audio", title: "Night sounds", acceptance: ["crickets"], agent: "worker" },
        { id: "P-03", laneId: "lane-ui", title: "Harvest counter", acceptance: ["counter shows"], agent: "worker" },
      ],
    }),
  ).state;
  s = must(claimLane(s, { memberId: "m-ana", laneId: "lane-world" })).state;
  s = must(claimLane(s, { memberId: "m-ben", laneId: "lane-ui" })).state;
  s = must(approvePlan(s, { actorId: "m-ana" })).state;
  s = must(startPhase(s, { actorId: "m-ana", phase: "implement" })).state;
  s = must(setTaskStatus(s, { taskId: "P-01", status: "doing" })).state;
  p.board = s;
  return p;
}

/** A friend joins through the Board's own join, as the room runs it. */
function joinLate(p: TestParty, id: string, name: string) {
  p.board = must(boardJoin(p.board, { id, name })).state;
}

const words = (t: string) => t.split(/\s+/).filter(Boolean).length;

test("Friend joins mid-session: the buddy gives a 30-second catch-up from the Board and offers open lanes or playtester", async () => {
  const p = underway();
  joinLate(p, "m-cy", "Cy");
  assert.equal(isMidSession(p.board, "m-cy"), true);
  assert.equal(isMidSession(p.board, "m-ana"), false, "the host is never caught up");
  await p.join("m-cy");
  const hello = p.last("m-cy");
  assert.match(hello, /^Hi Cy, .* here. Quick catch-up:/);
  assert.match(hello, /"Glow garden": Grow glowing mushrooms/, "the pitch");
  assert.match(hello, /the studio is building it/, "the phase");
  assert.match(hello, /Ana and Ben are here/, "who is here");
  assert.match(hello, /Ana has World and Ben has UI/, "who owns what");
  assert.match(hello, /Being built now: Mushroom beds/, "what is being built");
  assert.match(hello, /open lane \(Audio\)/, "an open lane");
  assert.match(hello, /"playtester"/, "or the playtester role");
  assert.ok(words(catchUp(p.board, "m-cy").text) <= CATCHUP_MAX_WORDS, "about 30 seconds");
  // Cy takes the open lane by chat.
  await p.chat("m-cy", "I'll take audio");
  assert.equal(p.board.lanes.find((l) => l.id === "lane-audio")?.ownerId, "m-cy");
  assert.match(p.last("m-cy"), /you direct Audio now/);
});

test("Friend joins mid-session: a lane goes through realize's claim when a plan exists, and playtester is remembered", async () => {
  const p = underway();
  const claims: string[] = [];
  partyActions.set("p1", { claimLane: (m, l) => (claims.push(`${m}:${l}`), { ok: true }) });
  try {
    joinLate(p, "m-cy", "Cy");
    joinLate(p, "m-dee", "Dee");
    await p.join("m-cy");
    await p.join("m-dee");
    await p.chat("m-cy", "take Audio please");
    assert.deepEqual(claims, ["m-cy:lane-audio"]);
    await p.chat("m-dee", "playtester");
    assert.match(p.last("m-dee"), /You're our playtester/);
    p.client("m-ana", { type: "start-phase", phase: "play" });
    await p.settle();
    assert.ok(p.linesFor("m-dee").some((l) => /You're our playtester: try it first/.test(l)), "pinged when the build is ready");
    assert.ok(!p.linesFor("m-cy").some((l) => /You're our playtester: try it first/.test(l)));
  } finally {
    partyActions.clear("p1");
  }
});

test("Friend joins mid-session: the Board's \"Be the playtester\" button works after the friend took a lane", async () => {
  const p = underway();
  partyActions.set("p1", { claimLane: () => ({ ok: true }) });
  try {
    joinLate(p, "m-eve", "Eve");
    await p.join("m-eve");
    await p.chat("m-eve", "take Audio");
    assert.match(p.last("m-eve"), /you direct Audio now/);
    await p.chat("m-eve", "I'll be the playtester");
    assert.match(p.last("m-eve"), /You're our playtester/);
  } finally {
    partyActions.clear("p1");
  }
});

test("Friend joins mid-session: during ideate the catch-up names the pitches so far and leads into the warm-up", async () => {
  const p = new TestParty([
    { id: "m-ana", name: "Ana" },
    { id: "m-ben", name: "Ben" },
  ]);
  p.postAs("m-ana", "Glow garden", "Grow glowing mushrooms at night");
  p.client("m-ana", { type: "start-phase", phase: "ideate" });
  await p.settle();
  joinLate(p, "m-cy", "Cy");
  await p.join("m-cy");
  assert.match(p.last("m-cy"), /Pitches so far: "Glow garden"\. Ana and Ben are here\. Right now we're picking an idea\. Tell me an idea/);
  assert.doesNotMatch(p.last("m-cy"), /playtester/);
});

test("Scope creep: the Producer flags an MMO against GameSoul scope, offers a smaller version or a later sprint, and records the choice", async () => {
  const p = underway();
  const dir = mkdtempSync(join(tmpdir(), "bp-scope-"));
  scopeLog.register("p1", { gameDir: dir, soul: () => ({ scope: { size: "one-sitting", playMinutes: 10, summary: "one sitting" } }) });
  try {
    await p.join("m-ben");
    await p.chat("m-ben", "ok"); // warm-up answer
    // An ordinary idea still becomes a card draft.
    await p.chat("m-ben", "add a moon that rises");
    assert.match(p.last("m-ben"), /May I post this|post/i);
    await p.chat("m-ben", "yes");
    assert.ok(p.board.cards.some((c) => c.authorId === "m-ben" && /moon/i.test(c.oneLine)), "posted after a yes");
    await p.chat("m-ben", "add an MMO with thousands of players");
    const flag = p.last("m-ben");
    assert.match(flag, /The Producer flags that one: MMO-sized online world is bigger than this game's scope \(one sitting, about 10 minutes\)/);
    assert.match(flag, /a\) a smaller version now: a shared world just for this party/);
    assert.match(flag, /b\) park it for a later sprint/);
    await p.chat("m-ben", "hmm");
    assert.match(p.last("m-ben"), /Say "a" for the smaller version/);
    await p.chat("m-ben", "b");
    assert.match(p.last("m-ben"), /Parked for a later sprint: MMO-sized online world/);
    await p.chat("m-ben", "let's make it open world");
    await p.chat("m-ben", "a");
    assert.match(p.last("m-ben"), /On the Board as an idea: one small hand-made area/);
    assert.ok(p.board.cards.some((c) => c.authorId === "m-ben" && c.title.startsWith("Smaller:")));
    const saved = JSON.parse(readFileSync(join(dir, ".buildparty", "scope.json"), "utf8")) as { choices: { choice: string; items: string[]; memberId: string }[] };
    assert.deepEqual(saved.choices.map((c) => [c.memberId, c.items.join(), c.choice]), [
      ["m-ben", "MMO-sized online world", "later"],
      ["m-ben", "Open world", "smaller"],
    ]);
    // Multiplayer inside a party is not creep.
    await p.chat("m-ben", "add co-op for two players");
    assert.doesNotMatch(p.last("m-ben"), /Producer flags/);
  } finally {
    scopeLog.clear("p1");
  }
});

test("Copying a named game or real IP: the buddy declines to card it and offers an original take", async () => {
  const p = underway();
  await p.join("m-ben");
  await p.chat("m-ben", "ok");
  await p.chat("m-ben", "add pikachu as a pet");
  assert.match(p.last("m-ben"), /I can't put "pikachu" on a card: we keep everything original\. How about: A creature-collecting adventure/);
  assert.equal(p.posts("m-ben").length, 0);
});

test("A change breaks the game: the buddy explains a failed gate in plain words and offers a fix or a rollback", () => {
  const line = explainEvent({ type: "task-status", taskId: "P-02", status: "failed", previous: "doing" }, () => "Night sounds");
  assert.match(line ?? "", /"Night sounds"\) didn't pass its checks/);
  assert.match(line ?? "", /never reached the live world/);
  assert.match(line ?? "", /fix/);
  assert.match(line ?? "", /roll back/);
});

test("Kids or mixed ages: the host's content level reaches every buddy's model prompt, read per call", () => {
  let level: "everyone" | "teen" | "mature" = "everyone";
  const m = new ClaudeBuddyModel(new SpendMeter(1), {} as never, { contentLevel: () => level });
  assert.ok(m.system.endsWith(levelRule("everyone")));
  level = "teen";
  assert.ok(m.system.endsWith(levelRule("teen")), "a host's change applies at once");
});

test("Cost runaway: a buddy's model spend lands on the party's budget meter, charged to its friend", async () => {
  budgets.reset();
  const p = underway();
  const hub = p.hub as unknown as { o: { modelFor?: unknown } };
  hub.o.modelFor = (_id: string, meter: SpendMeter) => ({
    chat: async () => {
      meter.add("claude-haiku-5-5", { input_tokens: 1000, output_tokens: 1000 });
      return "Hi Ben! What game made you grin lately?";
    },
  });
  await p.join("m-ben");
  await p.chat("m-ben", "hello there");
  const v = budgets.party("p1").view();
  assert.ok(v.spentUsd > 0);
  assert.deepEqual(v.perAgent.map((a) => a.agent), ["buddy"]);
  assert.equal(v.recent[0].memberId, "m-ben");
  // A chat ask (a cost estimate for the host) reads the line before the buddy does.
  const heard: string[] = [];
  chatAsks.open("p1", { id: "x", memberId: "m-ana", hear: (t) => (heard.push(t), /^yes/.test(t)) });
  try {
    await p.chat("m-ana", "yes go");
    assert.deepEqual(heard, ["yes go"]);
    assert.equal(p.linesFor("m-ana").length, 0, "the buddy stays quiet about an answered ask");
  } finally {
    chatAsks.clear("p1");
  }
});
