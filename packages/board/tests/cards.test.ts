import { test } from "node:test";
import assert from "node:assert/strict";
import { addCard, candidates, leave, mergeCards, score, setMode, tally, vote } from "../src/index.ts";
import { err, ok, party, withPitches } from "./helpers.ts";

test("addCard: members and the Director add cards; ids are generated or given", () => {
  let s = party();
  const r = ok(addCard(s, { authorId: "m2", kind: "pitch", title: "Cozy raid", oneLine: "farm by day, raid by night", refs: ["Stardew"] }));
  assert.deepEqual(r.events, [{ type: "card-added", cardId: "c1" }]);
  assert.deepEqual(r.state.cards[0].votes, {});
  assert.equal("imageUrl" in r.state.cards[0], false);
  s = r.state;
  s = ok(addCard(s, { id: "inspire-1", authorId: "director", kind: "pitch", title: "Vibe", oneLine: "glowing caves", imageUrl: "https://example.com/a.png" })).state;
  assert.equal(s.cards[1].imageUrl, "https://example.com/a.png");
  err(addCard(s, { id: "inspire-1", authorId: "m1", kind: "idea", title: "x", oneLine: "y" }), "duplicate-id");
  err(addCard(s, { authorId: "ghost", kind: "idea", title: "x", oneLine: "y" }), "unknown-member");
  err(addCard(s, { authorId: "m1", kind: "merged" as never, title: "x", oneLine: "y" }), "invalid-input");
  err(addCard(s, { authorId: "m1", kind: "idea", title: "", oneLine: "y" }), "invalid-input");
});

test("vote: one vote per member per card; changing and withdrawing", () => {
  let s = withPitches(party());
  let r = ok(vote(s, { memberId: "m2", cardId: "c1", value: 1 }));
  assert.deepEqual(r.events, [{ type: "vote-changed", cardId: "c1", memberId: "m2", value: 1, previous: 0 }]);
  s = r.state;
  r = ok(vote(s, { memberId: "m2", cardId: "c1", value: 1 }));
  assert.deepEqual(r.events, [], "same vote twice is a no-op");
  assert.equal(score(r.state.cards[0]), 1, "voting twice does not count twice");
  r = ok(vote(s, { memberId: "m2", cardId: "c1", value: -1 }));
  assert.deepEqual(r.events, [{ type: "vote-changed", cardId: "c1", memberId: "m2", value: -1, previous: 1 }]);
  assert.equal(score(r.state.cards[0]), -1);
  r = ok(vote(r.state, { memberId: "m2", cardId: "c1", value: 0 }));
  assert.deepEqual(r.state.cards[0].votes, {});
  err(vote(s, { memberId: "ghost", cardId: "c1", value: 1 }), "unknown-member");
  err(vote(s, { memberId: "m2", cardId: "c99", value: 1 }), "unknown-card");
  err(vote(s, { memberId: "m2", cardId: "c1", value: 2 as never }), "invalid-input");
  s = ok(addCard(s, { authorId: "m3", kind: "objection", title: "No PvP", oneLine: "I hate PvP" })).state;
  err(vote(s, { memberId: "m2", cardId: "c4", value: 1 }), "not-allowed");
});

test("mergeCards: Director merges pitches; parents leave the tally", () => {
  let s = withPitches(party());
  const r = ok(mergeCards(s, { cardIds: ["c1", "c2"], title: "Cozy base with PvP raids", oneLine: "both" }));
  assert.deepEqual(r.events, [{ type: "cards-merged", cardId: "c4", parentIds: ["c1", "c2"] }]);
  const merged = r.state.cards[3];
  assert.equal(merged.kind, "merged");
  assert.equal(merged.authorId, "director");
  assert.deepEqual(merged.parentIds, ["c1", "c2"]);
  assert.deepEqual(candidates(r.state).map((c) => c.id), ["c3", "c4"]);
  s = ok(addCard(s, { authorId: "m1", kind: "pitch", title: "A", oneLine: "a", refs: ["x", "y"] })).state;
  s = ok(addCard(s, { authorId: "m2", kind: "pitch", title: "B", oneLine: "b", refs: ["y", "z"] })).state;
  const refs = ok(mergeCards(s, { cardIds: ["c4", "c5"], title: "AB", oneLine: "ab", authorId: "m3" })).state.cards[5].refs;
  assert.deepEqual(refs, ["x", "y", "z"], "refs are unioned");
  assert.deepEqual(ok(mergeCards(s, { id: "m-1", cardIds: ["c4", "c5"], title: "AB", oneLine: "ab", refs: ["q"] })).state.cards[5].refs, ["q"]);
  err(mergeCards(s, { cardIds: ["c1"], title: "x", oneLine: "y" }), "invalid-input");
  err(mergeCards(s, { cardIds: ["c1", "c1"], title: "x", oneLine: "y" }), "invalid-input");
  err(mergeCards(s, { cardIds: ["c1", "c99"], title: "x", oneLine: "y" }), "unknown-card");
  err(mergeCards(s, { cardIds: ["c1", "c2"], title: "x", oneLine: "y", authorId: "ghost" }), "unknown-member");
  err(mergeCards(s, { id: "c1", cardIds: ["c1", "c2"], title: "x", oneLine: "y" }), "duplicate-id");
  s = ok(addCard(s, { authorId: "m3", kind: "objection", title: "No", oneLine: "no" })).state;
  err(mergeCards(s, { cardIds: ["c1", "c6"], title: "x", oneLine: "y" }), "not-allowed");
});

test("tally: clear winner by sum of votes", () => {
  let s = withPitches(party());
  s = ok(vote(s, { memberId: "m1", cardId: "c2", value: 1 })).state;
  s = ok(vote(s, { memberId: "m2", cardId: "c2", value: 1 })).state;
  s = ok(vote(s, { memberId: "m3", cardId: "c1", value: 1 })).state;
  s = ok(vote(s, { memberId: "m1", cardId: "c3", value: -1 })).state;
  const r = ok(tally(s));
  assert.deepEqual(r.events, [{ type: "tally", round: 1, outcome: { kind: "winner", cardId: "c2", score: 2, reason: "most-votes" } }]);
  assert.equal(r.state, s, "a plain tally does not change the state");
});

test("tally: tie in everyone mode means a runoff with fresh votes", () => {
  let s = withPitches(party());
  s = ok(vote(s, { memberId: "m1", cardId: "c1", value: 1 })).state;
  s = ok(vote(s, { memberId: "m2", cardId: "c2", value: 1 })).state;
  s = ok(vote(s, { memberId: "m3", cardId: "c3", value: -1 })).state;
  const r = ok(tally(s));
  assert.deepEqual(r.events[0], { type: "tally", round: 1, outcome: { kind: "runoff", cardIds: ["c1", "c2"], score: 1 } });
  assert.deepEqual(r.state.cards[0].votes, {});
  assert.deepEqual(r.state.cards[1].votes, {});
  assert.deepEqual(r.state.cards[2].votes, { m3: -1 }, "cards outside the runoff keep their votes");
  // Runoff round: Bo breaks the tie.
  let s2 = ok(vote(r.state, { memberId: "m3", cardId: "c2", value: 1 })).state;
  const w = ok(tally(s2, { cardIds: ["c1", "c2"], round: 2 }));
  assert.deepEqual(w.events[0], { type: "tally", round: 2, outcome: { kind: "winner", cardId: "c2", score: 1, reason: "most-votes" } });
  // Still tied in round 2: the host's +1 decides.
  s2 = ok(vote(r.state, { memberId: "m1", cardId: "c2", value: 1 })).state;
  s2 = ok(vote(s2, { memberId: "m2", cardId: "c1", value: 1 })).state;
  const h = ok(tally(s2, { cardIds: ["c1", "c2"], round: 2 }));
  assert.deepEqual(h.events[0], { type: "tally", round: 2, outcome: { kind: "winner", cardId: "c2", score: 1, reason: "host" } });
  // Host backed neither: the card posted first wins, so a vote always ends.
  s2 = ok(vote(r.state, { memberId: "m2", cardId: "c2", value: 1 })).state;
  s2 = ok(vote(s2, { memberId: "m3", cardId: "c1", value: 1 })).state;
  const b = ok(tally(s2, { cardIds: ["c1", "c2"], round: 2 }));
  assert.deepEqual(b.events[0], { type: "tally", round: 2, outcome: { kind: "winner", cardId: "c1", score: 1, reason: "board-order" } });
});

test("tally: inspire mode ties also go to a runoff", () => {
  let s = ok(setMode(party(), { actorId: "m1", mode: "inspire" })).state;
  s = withPitches(s, 2);
  s = ok(vote(s, { memberId: "m1", cardId: "c1", value: 1 })).state;
  s = ok(vote(s, { memberId: "m2", cardId: "c2", value: 1 })).state;
  assert.equal((ok(tally(s)).events[0] as { outcome: { kind: string } }).outcome.kind, "runoff");
});

test("tally: tie in leader mode goes to the leader", () => {
  let s = ok(setMode(party(), { actorId: "m1", mode: "leader", leaderId: "m2" })).state;
  s = withPitches(s);
  s = ok(vote(s, { memberId: "m1", cardId: "c1", value: 1 })).state;
  s = ok(vote(s, { memberId: "m2", cardId: "c3", value: 1 })).state;
  const r = ok(tally(s));
  assert.deepEqual(r.events[0], { type: "tally", round: 1, outcome: { kind: "winner", cardId: "c3", score: 1, reason: "leader" } });
  assert.deepEqual(r.state.cards[0].votes, { m1: 1 }, "no runoff in leader mode");
  // Leader backed both tied cards: the leader must pick.
  s = ok(vote(s, { memberId: "m2", cardId: "c1", value: 1 })).state;
  s = ok(vote(s, { memberId: "m3", cardId: "c3", value: 1 })).state;
  const d = ok(tally(s));
  assert.deepEqual(d.events[0], { type: "tally", round: 1, outcome: { kind: "leader-decides", cardIds: ["c1", "c3"], leaderId: "m2", score: 2 } });
});

test("tally: leader mode falls back to the host when the leader left", () => {
  let s = ok(setMode(party(), { actorId: "m1", mode: "leader", leaderId: "m3" })).state;
  s = withPitches(s, 2);
  s = ok(leave(s, { memberId: "m3" })).state;
  s = ok(vote(s, { memberId: "m1", cardId: "c2", value: 1 })).state;
  s = ok(vote(s, { memberId: "m2", cardId: "c1", value: 1 })).state;
  const r = ok(tally(s));
  assert.deepEqual(r.events[0], { type: "tally", round: 1, outcome: { kind: "winner", cardId: "c2", score: 1, reason: "leader" } });
  const noLeader = structuredClone(s);
  delete noLeader.party.leaderId;
  assert.equal((ok(tally(noLeader)).events[0] as { outcome: { reason: string } }).outcome.reason, "leader");
});

test("tally: no votes, no candidates, bad cardIds", () => {
  let s = party();
  err(tally(s), "no-candidates");
  s = ok(addCard(s, { authorId: "m1", kind: "idea", title: "x", oneLine: "y" })).state;
  err(tally(s), "no-candidates", );
  s = withPitches(s, 2);
  assert.deepEqual(ok(tally(s)).events[0], { type: "tally", round: 1, outcome: { kind: "no-votes", cardIds: ["c2", "c3"] } });
  err(tally(s, { cardIds: ["c1"] }), "unknown-card");
  err(tally(s, { round: 0 }), "invalid-input");
  s = ok(vote(s, { memberId: "m1", cardId: "c2", value: -1 })).state;
  const only = ok(tally(s, { cardIds: ["c2"] }));
  assert.deepEqual(only.events[0], { type: "tally", round: 1, outcome: { kind: "winner", cardId: "c2", score: -1, reason: "most-votes" } });
});

test("typed links (protocol 2): addCard keeps them, mergeCards joins the parents' links without duplicates", () => {
  let s = party();
  s = ok(addCard(s, { authorId: "m1", kind: "pitch", title: "A", oneLine: "a", links: [{ kind: "game", value: "cozy farm" }, { kind: "member", value: "m2" }] })).state;
  s = ok(addCard(s, { authorId: "m2", kind: "pitch", title: "B", oneLine: "b", links: [{ kind: "game", value: "cozy farm" }, { kind: "url", value: "https://example.com" }] })).state;
  s = ok(addCard(s, { authorId: "m2", kind: "pitch", title: "C", oneLine: "c" })).state;
  assert.deepEqual(s.cards[0].links, [{ kind: "game", value: "cozy farm" }, { kind: "member", value: "m2" }]);
  assert.equal("links" in s.cards[2], false, "no links given: none stored (version 1 shape)");
  err(addCard(s, { authorId: "m1", kind: "idea", title: "x", oneLine: "y", links: [{ kind: "file" as never, value: "x" }] }), "invalid-input");
  const m = ok(mergeCards(s, { cardIds: ["c1", "c2"], title: "AB", oneLine: "ab" })).state.cards.at(-1)!;
  assert.deepEqual(m.links, [{ kind: "game", value: "cozy farm" }, { kind: "member", value: "m2" }, { kind: "url", value: "https://example.com" }]);
  const given = ok(mergeCards(s, { cardIds: ["c1", "c2"], title: "AB", oneLine: "ab", links: [{ kind: "card", value: "c1" }] })).state.cards.at(-1)!;
  assert.deepEqual(given.links, [{ kind: "card", value: "c1" }]);
  const one = ok(mergeCards(s, { cardIds: ["c1", "c3"], title: "x", oneLine: "y" })).state.cards.at(-1)!;
  assert.equal(one.links?.length, 2, "links from the one parent that has them");
  const none = ok(mergeCards(ok(addCard(s, { authorId: "m1", kind: "pitch", title: "D", oneLine: "d" })).state, { cardIds: ["c3", "c4"], title: "x", oneLine: "y" })).state.cards.at(-1)!;
  assert.equal("links" in none, false, "no parent links: none stored");
});

test("cardLinks: typed links as stored; version 1 refs read as typed links", async () => {
  const { cardLinks, linkValues } = await import("../src/index.ts");
  const base = { id: "c1", authorId: "m1", kind: "idea" as const, title: "t", oneLine: "o", votes: {} };
  const v1 = { ...base, refs: ["card:c0", "to:m2", "vibe:cozy", "https://example.com/x", "a cozy farm game"] };
  assert.deepEqual(cardLinks(v1), [
    { kind: "card", value: "c0" },
    { kind: "member", value: "m2" },
    { kind: "vibe", value: "cozy" },
    { kind: "url", value: "https://example.com/x" },
    { kind: "game", value: "a cozy farm game" },
  ]);
  const v2 = { ...base, refs: ["ignored"], links: [{ kind: "card" as const, value: "c9" }] };
  assert.deepEqual(cardLinks(v2), [{ kind: "card", value: "c9" }], "typed links win over old refs");
  assert.deepEqual(linkValues(v1, "member"), ["m2"]);
});
