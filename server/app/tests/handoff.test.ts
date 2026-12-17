/**
 * T-15 hand-off fix: a leader-mode Director straight into a RealizeSession.
 * The accepted add-on (a mechanic only the Director's GameSoul.md knows) and
 * the Later list must survive into realize, not be re-derived from the
 * winning card's one line.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as board from "@buildparty/board";
import type { ActionResult, BoardEvent } from "@buildparty/board";
import type { BoardState } from "@buildparty/protocol";
import { Director, type DirectorResult } from "../../agents/director/src/index.ts";
import { FakeArtDirectorModel, FakeProducerModel, ideateFromGameDir, RealizeSession } from "../../agents/producer/src/index.ts";

const ACTIONS: Record<string, (s: BoardState, i: any) => ActionResult> = {
  join: board.join, leave: board.leave, addCard: board.addCard, vote: board.vote, mergeCards: board.mergeCards,
  tally: board.tally, setMode: board.setMode, startPhase: board.startPhase, setConnected: board.setConnected,
  pushStatus: board.pushStatus, claimLane: board.claimLane, releaseLane: board.releaseLane,
  proposeTasks: board.proposeTasks, approvePlan: board.approvePlan, setTaskStatus: board.setTaskStatus,
};

function must<T extends ActionResult>(r: T): Extract<T, { ok: true }> {
  if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  return r as Extract<T, { ok: true }>;
}

test("leader mode: the accepted add-on and the Later list reach realize", async () => {
  let state = must(board.createBoard({ partyId: "p1", host: { id: "m1", name: "Mike" }, budgetUsd: 5 })).state;
  state = must(board.join(state, { id: "m2", name: "Ana" })).state;
  state = must(board.join(state, { id: "m3", name: "Bo" })).state;
  state = must(board.setMode(state, { actorId: "m1", mode: "leader", leaderId: "m1" })).state;
  let pending = 0;
  let done: DirectorResult | undefined;
  const link = {
    partyId: "p1",
    board: () => structuredClone(state),
    say: () => {},
    act(action: string, input: unknown): ActionResult {
      const r = ACTIONS[action](state, input);
      if (r.ok) {
        state = r.state;
        dispatch(r.events);
      }
      return r;
    },
  };
  const gamesRoot = mkdtempSync(join(tmpdir(), "bp-handoff-"));
  const director = new Director({ link, gamesRoot, onDone: (r: DirectorResult) => { done = r; } });
  function dispatch(events: BoardEvent[]) {
    if (!events.length) return;
    pending++;
    setImmediate(() => void director.onBoardEvents(events).finally(() => pending--));
  }
  director.attach(link);
  const settle = async () => {
    for (let i = 0; i < 200; i++) {
      await new Promise((r) => setImmediate(r));
      await director.idle();
      if (pending === 0) return;
    }
    throw new Error("did not settle");
  };
  const member = async (action: string, input: unknown) => {
    must(link.act(action, input));
    await settle();
  };
  const r = board.applyClientMessage(state, "m1", { v: 2, type: "start-phase", phase: "ideate" });
  state = must(r).state;
  dispatch(r.ok ? r.events : []);
  await settle();

  await member("addCard", { authorId: "m1", kind: "pitch", title: "Spore Hop", oneLine: "A platformer where you jump between giant mushrooms to reach the top of the forest." });
  const ideas: string[] = [];
  for (const [who, title, line] of [
    ["m2", "Rope swing", "Swing on a grappling rope between giant mushrooms"],
    ["m3", "Bounce caps", "Bouncy mushroom caps launch you twice as high"],
    ["m3", "Spore cloud", "Spore clouds slow you down for a moment"],
    ["m2", "Firefly trail", "Fireflies mark the safest path upward"],
  ]) {
    must(link.act("addCard", { authorId: who, kind: "idea", title, oneLine: line }));
    await settle();
    ideas.push(state.cards.at(-1)!.id);
  }
  for (const id of ideas) await member("vote", { memberId: "m1", cardId: id, value: 1 });
  assert.ok(done, `the Director finished (stage ${director.stage})`);

  const winner = state.cards.find((c) => c.id === done!.winnerId)!;
  const ideate = ideateFromGameDir(done!.gameDir, winner.oneLine);
  assert.ok(ideate.mechanics?.some((m) => /grappling rope/.test(m)), "GameSoul.md carries the accepted add-on");
  assert.ok(ideate.later?.some((l) => /Fireflies/.test(l)), "GameSoul.md parks the fourth mechanic in Later");

  const realize = new RealizeSession({
    link,
    gameDir: done!.gameDir,
    game: `games/${done!.slug}`,
    ideate,
    artDirector: new FakeArtDirectorModel(null),
    producer: new FakeProducerModel([null]),
  });
  await realize.start();
  const answers = realize.answers();
  assert.match(String(answers.mechanics), /grappling rope/, "the accepted add-on survives into realize");
  assert.equal(answers.pitch, ideate.pitch, "realize starts from the Director's pitch");
  assert.ok(realize.later().some((l) => /Fireflies/.test(l)), "the Later list survives into realize");
  director.close();
});

// ---------------------------------------------------------------- T-15b
// Every Director mode hands every ideate field to realize: pitch, genre, core
// loop, mechanics, tone, scope and Later, plus the Director's win condition
// and "not this" line (which realize used to regenerate).
import { readFileSync } from "node:fs";
import { parseGameSoul } from "../../flow/src/outputs.ts";
import { GENRES } from "../../flow/src/kits.ts";
import { SCOPES, TONES } from "../../flow/src/engine.ts";
import { FakeDirectorModel } from "../../agents/director/src/fake.ts";
import { TestParty } from "../../agents/director/tests/helpers.ts";

const COZY = ["Glow Garden", "A cozy game where you grow glowing mushrooms to light up a dark cave."];
const PVP = ["Mushroom Raiders", "A PvP arena where rival gardeners raid each other's mushroom patches."];
const JUMP = ["Spore Hop", "A platformer where you jump between giant mushrooms to reach the top of the forest."];

/** The Director's GameSoul.md, then realize started from ideateFromGameDir: every field must match. */
async function assertHandoff(p: TestParty) {
  const done = p.director.result;
  assert.ok(done, `the Director finished (stage ${p.director.stage})`);
  const soul = parseGameSoul(readFileSync(join(done.gameDir, ".buildparty", "GameSoul.md"), "utf8"));
  const winner = p.state.cards.find((c) => c.id === done.winnerId)!;
  const ideate = ideateFromGameDir(done.gameDir, winner.oneLine);
  for (const k of ["pitch", "genre", "coreLoop", "mechanics", "tone", "scope", "later"] as const) {
    assert.ok(ideate[k] !== undefined && ideate[k]!.length > 0, `the hand-off carries ${k}`);
  }
  assert.ok(soul.later.length > 0, "the scenario parks something in Later");

  const realize = new RealizeSession({
    link: { partyId: p.partyId, board: () => p.board(), say: () => {}, act: (action: string, input: unknown) => p.member(action, input) },
    gameDir: done.gameDir,
    game: `games/${done.slug}`,
    ideate,
    artDirector: new FakeArtDirectorModel(null),
    producer: new FakeProducerModel([null]),
  });
  await realize.start();
  const a = realize.answers();
  assert.equal(a.pitch, soul.pitch, "pitch");
  assert.equal(GENRES.find((g) => g.id === a.genre)?.label, soul.genre, "genre");
  assert.equal(a.coreLoop, soul.coreLoop, "core loop");
  assert.deepEqual(a.mechanics, soul.mechanics, "mechanics");
  assert.equal(TONES.find((t) => t.id === a.tone)?.label, soul.tone, "tone");
  assert.equal(SCOPES.find((s) => s.id === a.scope)?.id, soul.scope.size, "scope");
  for (const l of soul.later) assert.ok(realize.later().includes(l), `Later keeps "${l}"`);
  assert.equal(ideate.winCondition, soul.winCondition, "the win condition is handed over");
  assert.equal(ideate.notThis, soul.notThis, "the not-this line is handed over");
  p.director.close();
  return { soul, ideate, realize };
}

test("everyone mode: every ideate field reaches realize", async () => {
  const p = new TestParty();
  await p.startIdeate();
  await p.pitch("m1", COZY[0], COZY[1]);
  await p.pitch("m2", PVP[0], PVP[1]);
  await p.pitch("m3", JUMP[0], "A platformer where you jump between giant mushrooms across 100 levels to reach the top of the forest.");
  const x = p.voteCards().find((c) => /100 levels/.test(c.oneLine))!;
  assert.ok(x, "a merged card built on the 100-level pitch");
  for (const m of ["m1", "m2", "m3"]) await p.vote(m, x.id);
  await assertHandoff(p);
});

test("inspire mode: every ideate field reaches realize", async () => {
  const model = new FakeDirectorModel({
    inspire: [[
      { title: "Kite Race", oneLine: "Race paper kites through a windy canyon across 100 levels, dodging gusts." },
      { title: "Balloon Pop", oneLine: "Pop rising balloons with a slingshot before they escape." },
      { title: "Snail Sprint", oneLine: "Steer a speedy snail along a garden wall before the rain comes." },
    ]],
  });
  const p = new TestParty(undefined, { mode: "inspire", model });
  await p.startIdeate();
  const skill = p.byDirector("idea").find((c) => (c.links ?? []).some((l) => l.kind === "vibe" && l.value === "skill"))!;
  for (const m of ["m1", "m2", "m3"]) await p.vote(m, skill.id);
  const [kite] = p.voteCards();
  for (const m of ["m1", "m2", "m3"]) await p.vote(m, kite.id);
  await assertHandoff(p);
});

test("leader mode: every ideate field reaches realize, and the pitch does not promise the parked add-on", async () => {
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
  const { soul, realize } = await assertHandoff(p);
  assert.ok(soul.later.some((l) => /Fireflies/.test(l)), "the fourth add-on is parked");
  assert.doesNotMatch(soul.pitch, /firefl/i, "the pitch does not promise the parked add-on");
  assert.doesNotMatch(String(realize.answers().pitch), /firefl/i, "nor does realize's pitch");
});
