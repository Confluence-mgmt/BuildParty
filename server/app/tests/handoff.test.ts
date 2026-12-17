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
