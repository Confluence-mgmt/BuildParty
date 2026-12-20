// UI-3: the Director runs its group votes as hidden, timed Board vote sessions.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { boardView } from "@buildparty/board";
import { TestParty } from "./helpers.ts";

const PITCHES: [string, string][] = [
  ["Glow Garden", "A cozy game where you grow glowing mushrooms to light up a dark cave."],
  ["Mushroom Raiders", "A PvP arena where rival gardeners raid each other's mushroom patches."],
  ["Spore Hop", "A platformer where you jump between giant mushrooms to reach the top of the forest."],
];

async function toVote(p: TestParty): Promise<string[]> {
  await p.startIdeate();
  for (const [i, [title, line]] of PITCHES.entries()) await p.pitch(`m${i + 1}`, title, line);
  assert.equal(p.director.stage, "vote");
  return p.director.voteIds;
}

describe("UI-3 vote sessions", () => {
  it("opens a session over the vote's cards; the Director's avatar line names them; votes stay hidden until everyone voted", async () => {
    const p = new TestParty();
    const ids = await toVote(p);
    const vs = p.state.vote!;
    assert.equal(vs.status, "open");
    assert.deepEqual(vs.options, ids);
    assert.equal(vs.perPerson, 1);
    assert.equal(vs.id, p.director.voteSessionId);
    assert.deepEqual(p.state.status.find((s) => s.agent === "director")?.cardIds, ids);
    await p.vote("m1", ids[0]);
    await p.vote("m2", ids[0]);
    assert.equal(p.director.stage, "vote");
    assert.deepEqual(boardView(p.state, "m3").cards.find((c) => c.id === ids[0])?.votes, {}, "Bo cannot see the others' picks");
    assert.deepEqual(p.state.vote?.done, ["m1", "m2"]);
    await p.vote("m3", ids[1]);
    assert.equal(p.state.vote?.endedBy, "all-done");
    assert.deepEqual(p.state.vote?.result, { kind: "winner", cardIds: [ids[0]] });
    assert.equal(p.director.result?.winnerId, ids[0]);
  });

  it("the host's reveal ends the vote now and the same tally runs (a round-1 tie is a runoff)", async () => {
    const p = new TestParty();
    const ids = await toVote(p);
    await p.vote("m1", ids[0]);
    await p.vote("m2", ids[1]);
    assert.throws(() => p.client("m2", { type: "vote-reveal" }), /not-allowed/);
    p.client("m1", { v: 5, type: "vote-reveal" });
    await p.settle();
    assert.equal(p.director.round, 2, "a 1-1 tie opens a runoff");
    const runoff = p.state.vote!;
    assert.equal(runoff.status, "open");
    assert.deepEqual(runoff.options, [ids[0], ids[1]]);
    assert.equal(runoff.id, p.director.voteSessionId, "a new session for the runoff");
    // Everyone taps I'm done without voting: the round-2 no-votes rule picks the first card.
    for (const m of ["m1", "m2", "m3"]) p.client(m, { v: 5, type: "vote-done" });
    await p.settle();
    assert.equal(p.director.stage, "done");
    assert.equal(p.director.result?.winnerId, ids[0]);
  });

  it("the timer (the Director's wait) and the host's skip reveal the vote, marked as such", async () => {
    const p = new TestParty();
    const ids = await toVote(p);
    await p.vote("m2", ids[1]);
    await p.timeout();
    assert.equal(p.director.stage, "done");
    const winner = p.director.result?.winnerId;
    assert.equal(winner, ids[1]);
    const ended = p.log.filter((l) => l.action === "endVote").map((l) => (l.input as { endedBy: string }).endedBy);
    assert.deepEqual(ended, ["timer"]);

    const q = new TestParty();
    const qids = await toVote(q);
    await q.vote("m3", qids[0]);
    assert.equal(await q.director.skip("m1"), true);
    await q.settle();
    assert.equal(q.director.result?.winnerId, qids[0]);
    assert.deepEqual(q.log.filter((l) => l.action === "endVote").map((l) => (l.input as { endedBy: string }).endedBy), ["host"]);
  });

  it("inspire mode: the vibe vote and the pitch vote are both sessions", async () => {
    const p = new TestParty(undefined, { mode: "inspire" });
    await p.startIdeate();
    const vibes = p.state.vote!;
    assert.equal(vibes.kind, "vibes");
    assert.equal(vibes.options.length, 4);
    for (const m of ["m1", "m2", "m3"]) await p.vote(m, vibes.options[2]);
    assert.equal(p.state.vote?.kind, "pitches", "the pitches vote opened after the vibes reveal");
    assert.equal(p.state.vote?.status, "open");
    for (const m of ["m1", "m2", "m3"]) await p.vote(m, p.state.vote!.options[0]);
    assert.equal(p.director.stage, "done");
  });

  it("a restarted Director reuses the open session over the same cards", async () => {
    const p = new TestParty();
    const ids = await toVote(p);
    const id = p.state.vote!.id;
    // A mode switch back to everyone restarts the Director on the Board's merged cards.
    p.client("m1", { type: "set-mode", mode: "everyone" });
    await p.settle();
    assert.deepEqual(p.director.voteIds, ids);
    assert.equal(p.state.vote?.id, id);
    assert.equal(p.log.filter((l) => l.action === "startVote").length, 1);
    // The restarted wait ends at the session's own endsAt, not a fresh full wait.
    const waits = [...p.timers.pending.values()].map((t) => t.ms);
    assert.equal(waits.length, 1);
    assert.ok(waits[0] <= p.state.vote!.endsAt - Date.now() + 5, `wait ${waits[0]} ms is past the session's endsAt`);
    assert.ok(waits[0] < 3 * 60_000);
  });

  it("a host skip during the pitch wait does not mark a later vote as host-revealed", async () => {
    const p = new TestParty();
    await p.startIdeate();
    // Skip with no pitches yet: the Director keeps waiting for pitches.
    assert.equal(await p.director.skip("m1"), true);
    await p.settle();
    assert.equal(p.director.stage, "collect");
    for (const [i, [title, line]] of PITCHES.entries()) await p.pitch(`m${i + 1}`, title, line);
    if ((p.director.stage as string) !== "vote") return assert.fail(`expected a vote, got ${p.director.stage}`);
    await p.vote("m2", p.director.voteIds[0]);
    await p.timeout();
    const ended = p.log.filter((l) => l.action === "endVote").map((l) => (l.input as { endedBy: string }).endedBy);
    assert.deepEqual(ended, ["timer"]);
  });
});
