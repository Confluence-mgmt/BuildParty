// UI-3: hidden, timed vote sessions on the Board.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { BoardState, Session } from "@buildparty/protocol";
import {
  addCard,
  applyClientMessage,
  boardView,
  endVote,
  leave,
  openVote,
  picksUsed,
  revealVote,
  sessionView,
  setConnected,
  setMode,
  startVote,
  tally,
  vote,
  voteDone,
} from "../src/index.ts";
import { err, ok, party, withPitches } from "./helpers.ts";

const NOW = 1_700_000_000_000;

function voting(perPersonVotes = 1, s: BoardState = withPitches(party())): BoardState {
  return ok(startVote(s, { id: "v1", kind: "pitches", options: ["c1", "c2", "c3"], perPersonVotes, seconds: 90, now: NOW })).state;
}

test("startVote opens a timed session over cards; one at a time; checks its cards", () => {
  const s = withPitches(party());
  const r = ok(startVote(s, { kind: "pitches", options: ["c1", "c2"], perPersonVotes: 3, seconds: 90, now: NOW }));
  assert.deepEqual(r.events, [{ type: "vote-started", sessionId: `v${NOW.toString(36)}`, kind: "pitches", cardIds: ["c1", "c2"] }]);
  assert.deepEqual(r.state.vote, {
    id: `v${NOW.toString(36)}`,
    kind: "pitches",
    options: ["c1", "c2"],
    perPerson: 2,
    startedAt: NOW,
    endsAt: NOW + 90_000,
    done: [],
    status: "open",
  });
  assert.equal(openVote(r.state)?.perPerson, 2, "picks are capped at the number of options");
  err(startVote(r.state, { kind: "pitches", options: ["c1"], seconds: 90, now: NOW }), "bad-transition");
  err(startVote(s, { kind: "pitches", options: ["c1", "c1"], seconds: 90, now: NOW }), "invalid-input");
  err(startVote(s, { kind: "pitches", options: ["c9"], seconds: 90, now: NOW }), "unknown-card");
  err(startVote(s, { kind: "pitches", options: ["c1"], seconds: 1, now: NOW }), "invalid-input");
  const withObjection = ok(applyClientMessage(s, "m1", { v: 5, type: "vote", cardId: "c1", value: 1 })).state;
  err(startVote({ ...withObjection, cards: [...withObjection.cards, { ...withObjection.cards[0], id: "o1", kind: "objection" }] }, { kind: "pitches", options: ["o1"], seconds: 90, now: NOW }), "not-allowed");
});

test("a member whose earlier votes already count is done when the vote opens", () => {
  let s = withPitches(party());
  s = ok(vote(s, { memberId: "m2", cardId: "c1", value: 1 })).state;
  const r = ok(startVote(s, { id: "v1", kind: "pitches", options: ["c1", "c2"], seconds: 60, now: NOW }));
  assert.deepEqual(r.state.vote?.done, ["m2"]);
  assert.deepEqual(r.events.map((e) => e.type), ["vote-started", "vote-done"]);
});

test("picks: capped per person; done when every pick is used; final only after I'm done", () => {
  let s = voting(2);
  s = ok(vote(s, { memberId: "m2", cardId: "c1", value: 1 })).state;
  assert.deepEqual(s.vote?.done, [], "one of two picks: not done yet");
  // A -1 is still a vote (the Director's tie rules use sums), it is just not a pick.
  s = ok(vote(s, { memberId: "m2", cardId: "c3", value: -1 })).state;
  assert.deepEqual(s.vote?.done, []);
  const r = ok(vote(s, { memberId: "m2", cardId: "c2", value: 1 }));
  assert.deepEqual(r.events.map((e) => e.type), ["vote-changed", "vote-done"], "the last pick makes you done");
  s = r.state;
  assert.equal(picksUsed(s, s.vote!, "m2"), 2);
  err(vote(s, { memberId: "m2", cardId: "c3", value: 1 }), "not-allowed");
  // Taking a pick back un-does done, until you tap I'm done.
  s = ok(vote(s, { memberId: "m2", cardId: "c1", value: 0 })).state;
  assert.deepEqual(s.vote?.done, []);
  s = ok(vote(s, { memberId: "m2", cardId: "c1", value: 1 })).state;
  s = ok(voteDone(s, { memberId: "m2" })).state;
  assert.deepEqual(s.vote?.locked, ["m2"]);
  err(vote(s, { memberId: "m2", cardId: "c1", value: 0 }), "not-allowed");
  err(vote(s, { memberId: "m2", cardId: "c3", value: 0 }), "not-allowed");
  // Re-sending your current pick is a no-op, not a cap error.
  s = ok(vote(s, { memberId: "m3", cardId: "c1", value: 1 })).state;
  s = ok(vote(s, { memberId: "m3", cardId: "c2", value: 1 })).state;
  assert.deepEqual(ok(vote(s, { memberId: "m3", cardId: "c2", value: 1 })).events, []);
  // Cards outside the session vote as before.
  const out = ok(addCard(s, { authorId: "m1", kind: "idea", title: "Side idea", oneLine: "x" })).state;
  assert.deepEqual(ok(applyClientMessage(out, "m2", { v: 5, type: "vote", cardId: "c4", value: -1 })).events.map((e) => e.type), ["vote-changed"]);
});

test("one pick: any vote on the options counts as voted, as the Director always counted it", () => {
  let s = voting(1);
  s = ok(vote(s, { memberId: "m2", cardId: "c1", value: -1 })).state;
  assert.deepEqual(s.vote?.done, ["m2"]);
  s = ok(vote(s, { memberId: "m2", cardId: "c2", value: 1 })).state;
  assert.equal(picksUsed(s, s.vote!, "m2"), 1, "may still change before the reveal");
});

test("votes are hidden: each member's view (and every patch made from it) shows only their own picks", () => {
  let s = voting(1);
  s = ok(vote(s, { memberId: "m2", cardId: "c1", value: 1 })).state;
  s = ok(vote(s, { memberId: "m3", cardId: "c2", value: 1 })).state;
  const ana = boardView(s, "m2");
  assert.deepEqual(ana.cards.map((c) => c.votes), [{ m2: 1 }, {}, {}]);
  assert.deepEqual(boardView(s, "m3").cards.map((c) => c.votes), [{}, { m3: 1 }, {}]);
  assert.deepEqual(boardView(s, "m1").cards.map((c) => c.votes), [{}, {}, {}]);
  assert.deepEqual(boardView(s).cards.map((c) => c.votes), [{}, {}, {}], "an agent speaking to the group sees none");
  assert.equal(boardView(s, "director"), s, "the Director tallies the real votes");
  assert.deepEqual(ana.vote?.done, ["m2", "m3"], "who is done is shown, never what they picked");
  assert.ok(!JSON.stringify(ana).includes('"m3":1'));
  // Cards outside the session are not hidden.
  const out = structuredClone(s);
  out.cards[0].votes = { m2: 1 };
  out.vote!.options = ["c2", "c3"];
  assert.deepEqual(boardView(out, "m1").cards[0].votes, { m2: 1 });
  // Revealed: everyone sees every vote.
  const shown = ok(endVote(s, { endedBy: "host" })).state;
  assert.equal(boardView(shown, "m1"), shown);
  const noVote = party();
  assert.equal(boardView(noVote, "m1"), noVote);
});

test("end condition 1: the timer (endVote with now) reveals at endsAt, not before", () => {
  const s = voting(1);
  assert.equal(ok(endVote(s, { now: NOW + 89_999 })).state, s, "too early: nothing changes");
  const r = ok(endVote(s, { now: NOW + 90_000 }));
  assert.deepEqual(r.events, [{ type: "vote-revealed", sessionId: "v1", endedBy: "timer" }]);
  assert.equal(r.state.vote?.status, "revealed");
  assert.equal(r.state.vote?.endedBy, "timer");
  assert.equal(ok(endVote(r.state)).state, r.state, "nothing open: no-op");
  err(endVote(s, { endedBy: "nobody" as never }), "invalid-input");
  // A revealed session takes votes as before (the runoff opens a new session).
  ok(vote(r.state, { memberId: "m2", cardId: "c1", value: -1 }));
});

test("end condition 2: everyone connected taps I'm done (or uses their picks)", () => {
  let s = voting(3);
  s = ok(voteDone(s, { memberId: "m1" })).state;
  assert.deepEqual(ok(voteDone(s, { memberId: "m1" })).events, [], "twice is a no-op");
  s = ok(setConnected(s, { memberId: "m3", connected: false })).state;
  assert.equal(s.vote?.status, "open", "Ana is still voting");
  assert.equal(ok(setConnected(s, { memberId: "m3", connected: true })).state.vote?.status, "open");
  const r = ok(applyClientMessage(s, "m2", { v: 5, type: "vote-done" }));
  assert.deepEqual(r.events, [
    { type: "vote-done", sessionId: "v1", memberId: "m2" },
    { type: "vote-revealed", sessionId: "v1", endedBy: "all-done" },
  ]);
  err(voteDone(r.state, { memberId: "m2" }), "no-vote");
  err(voteDone(s, { memberId: "ghost" }), "unknown-member");
  err(voteDone(s, { memberId: "" }), "invalid-input");
});

test("end condition 3: the host (or the leader) reveals; nobody else can", () => {
  const s = voting(1);
  err(revealVote(s, { actorId: "m2" }), "not-allowed");
  err(applyClientMessage(s, "m3", { v: 5, type: "vote-reveal" }), "not-allowed");
  const r = ok(applyClientMessage(s, "m1", { v: 5, type: "vote-reveal" }));
  assert.deepEqual(r.events, [{ type: "vote-revealed", sessionId: "v1", endedBy: "host" }]);
  err(revealVote(r.state, { actorId: "m1" }), "no-vote");
  err(revealVote(s, { actorId: 7 as never }), "invalid-input");
  let lead = withPitches(party());
  lead = ok(setMode(lead, { actorId: "m1", mode: "leader", leaderId: "m2" })).state;
  lead = voting(1, lead);
  assert.equal(ok(revealVote(lead, { actorId: "m2" })).state.vote?.endedBy, "host");
});

test("the tally after a reveal follows the unchanged tie rules and is kept on the session", () => {
  // Winner by most votes.
  let s = voting(1);
  s = ok(vote(s, { memberId: "m1", cardId: "c2", value: 1 })).state;
  s = ok(vote(s, { memberId: "m2", cardId: "c2", value: 1 })).state;
  s = ok(vote(s, { memberId: "m3", cardId: "c1", value: 1 })).state;
  assert.equal(s.vote?.endedBy, "all-done");
  let t = ok(tally(s, { cardIds: ["c1", "c2", "c3"] }));
  assert.deepEqual(t.events, [{ type: "tally", outcome: { kind: "winner", cardId: "c2", score: 2, reason: "most-votes" }, round: 1 }]);
  assert.deepEqual(t.state.vote?.result, { kind: "winner", cardIds: ["c2"] });

  // A round-1 tie is a runoff (votes on the tied cards cleared), exactly as before.
  s = voting(1);
  s = ok(vote(s, { memberId: "m1", cardId: "c1", value: 1 })).state;
  s = ok(vote(s, { memberId: "m2", cardId: "c2", value: 1 })).state;
  s = ok(endVote(s, { endedBy: "host" })).state;
  t = ok(tally(s, { cardIds: ["c1", "c2", "c3"] }));
  assert.deepEqual(t.events, [{ type: "tally", outcome: { kind: "runoff", cardIds: ["c1", "c2"], score: 1 }, round: 1 }]);
  assert.deepEqual(t.state.vote?.result, { kind: "runoff", cardIds: ["c1", "c2"] });
  assert.deepEqual(t.state.cards[0].votes, {});

  // Round 2 tie: the host's pick, then board order.
  s = ok(startVote(t.state, { id: "v2", kind: "pitches", options: ["c1", "c2"], seconds: 60, now: NOW })).state;
  s = ok(vote(s, { memberId: "m1", cardId: "c2", value: 1 })).state;
  s = ok(vote(s, { memberId: "m2", cardId: "c1", value: 1 })).state;
  s = ok(endVote(s, { now: NOW + 60_000 })).state;
  t = ok(tally(s, { cardIds: ["c1", "c2"], round: 2 }));
  assert.deepEqual(t.events[0], { type: "tally", outcome: { kind: "winner", cardId: "c2", score: 1, reason: "host" }, round: 2 });

  // No votes at all.
  s = ok(endVote(voting(1), { endedBy: "timer" })).state;
  t = ok(tally(s, { cardIds: ["c1", "c2", "c3"] }));
  assert.deepEqual(t.state.vote?.result, { kind: "no-votes", cardIds: ["c1", "c2", "c3"] });

  // A tally over other cards, or while the vote is open, leaves the session alone.
  const open = voting(1);
  assert.equal(ok(tally(open, { cardIds: ["c1", "c2", "c3"] })).state.vote?.result, undefined);
  assert.equal(ok(tally(s, { cardIds: ["c1", "c2"] })).state.vote?.result, undefined);
  assert.equal(ok(tally(withPitches(party()), { cardIds: ["c1"] })).state.vote, undefined);
});

test("leader mode tie rules are unchanged under a session", () => {
  let s = withPitches(party());
  s = ok(setMode(s, { actorId: "m1", mode: "leader", leaderId: "m3" })).state;
  s = voting(1, s);
  s = ok(vote(s, { memberId: "m2", cardId: "c1", value: 1 })).state;
  s = ok(vote(s, { memberId: "m3", cardId: "c2", value: 1 })).state;
  s = ok(endVote(s, { endedBy: "host" })).state;
  const t = ok(tally(s, { cardIds: ["c1", "c2", "c3"] }));
  assert.deepEqual(t.events[0], { type: "tally", outcome: { kind: "winner", cardId: "c2", score: 1, reason: "leader" }, round: 1 });
});

test("a member who leaves is no longer counted; the vote closes on the rest", () => {
  let s = voting(1);
  s = ok(voteDone(s, { memberId: "m3" })).state;
  s = ok(leave(s, { memberId: "m3" })).state;
  assert.deepEqual(s.vote?.done, []);
  assert.deepEqual(s.vote?.locked, []);
  assert.deepEqual(ok(leave(withPitches(party()), { memberId: "m3" })).state.vote, undefined);
  // Mike and Ana voted; Bo leaves without voting: revealed.
  s = voting(1);
  s = ok(vote(s, { memberId: "m1", cardId: "c1", value: 1 })).state;
  s = ok(vote(s, { memberId: "m2", cardId: "c1", value: 1 })).state;
  const r = ok(leave(s, { memberId: "m3" }));
  assert.equal(r.state.vote?.endedBy, "all-done");
  // A drop does the same.
  assert.equal(ok(setConnected(s, { memberId: "m3", connected: false })).state.vote?.endedBy, "all-done");
});

test("sessionView hides a hidden question's votes except the viewer's own", () => {
  const session: Session = {
    stage: "questions",
    question: { step: "artStyle", text: "Pick a look", options: [{ id: "s1", label: "Ink" }], recommended: "s1", deadline: NOW, votes: { m1: "s1", m2: "s2" }, hidden: true },
  };
  assert.deepEqual(sessionView(session, "m2").question, { ...session.question, votes: { m2: "s2" }, voted: ["m1", "m2"] });
  assert.deepEqual(sessionView(session, "m3").question?.votes, {});
  assert.deepEqual(sessionView(session).question?.votes, {});
  const open: Session = { ...session, question: { ...session.question!, hidden: false } };
  assert.equal(sessionView(open, "m1"), open);
  const none: Session = { stage: "idle" };
  assert.equal(sessionView(none, "m1"), none);
});

test("UI-8: asset cards (Start from this) take votes and a hidden vote over them, tallied only when named", () => {
  let s = withPitches(party(), 1);
  s = ok(addCard(s, { authorId: "m2", kind: "asset", title: "Knight", oneLine: "Start from this 3D model", links: [{ kind: "asset", value: "kenney/mini-characters/knight" }] })).state;
  s = ok(addCard(s, { authorId: "m3", kind: "asset", title: "Slime", oneLine: "Start from this 3D model", links: [{ kind: "asset", value: "quaternius/monsters/slime" }] })).state;
  const [knight, slime] = ["c2", "c3"];
  s = ok(startVote(s, { id: "v1", kind: "pitches", options: [knight, slime], seconds: 60, now: NOW })).state;
  s = ok(vote(s, { memberId: "m2", cardId: knight, value: 1 })).state;
  s = ok(vote(s, { memberId: "m3", cardId: knight, value: 1 })).state;
  s = ok(revealVote(s, { actorId: "m1" })).state;
  const r = ok(tally(s, { cardIds: [knight, slime] }));
  assert.deepEqual(r.events[0], { type: "tally", outcome: { kind: "winner", cardId: knight, score: 2, reason: "most-votes" }, round: 1 });
  // Never a default candidate: the game pitch vote ignores them.
  const pitchOnly = ok(tally(s));
  assert.ok(!(pitchOnly.events[0] as { outcome: { cardIds?: string[] } }).outcome.cardIds?.includes(knight));
});
