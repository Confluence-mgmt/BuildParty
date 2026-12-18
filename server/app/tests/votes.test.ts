/**
 * UI-3 acceptance (server): hidden, timed votes over a real PartyRoom with
 * three Colyseus clients. While a vote session is open no state message a
 * client receives (full or patch) carries another member's pick; the votes
 * arrive at the reveal. All three end conditions work: everyone done, the
 * host's reveal, and the timer (endVote). The hidden style question shows
 * each member only their own vote, and the host's reveal settles it.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { ClientMessage, Session } from "@buildparty/protocol";
import type { BuddyGateway, PartyLink } from "../src/buddy.ts";
import { createPartyServer, type PartyServer } from "../src/server.ts";
import { Friend, postJson, testConfig, until } from "./helpers.ts";

const NOW = Date.now();

async function party(app: PartyServer, base: string, ws: string) {
  const created = await postJson(base, "/parties", { hostName: "Ana", budgetUsd: 5 });
  const { partyId, hostToken, inviteToken } = created.json;
  const ana = await (await Friend.join(ws, partyId, { name: "Ana", hostToken })).ready();
  const ben = await (await Friend.join(ws, partyId, { name: "Ben", inviteToken })).ready();
  const cy = await (await Friend.join(ws, partyId, { name: "Cy", inviteToken })).ready();
  const friends = [ana, ben, cy];
  await until(() => friends.every((f) => f.board?.members.length === 3 && f.board.members.every((m) => m.connected)), "3 connected members");
  const room = (await app.ensureRoom(partyId))!;
  for (const [id, title] of [["c1", "Slime farm"], ["c2", "Space golf"], ["c3", "Moss maze"]]) {
    assert.ok(room.act("addCard", { id, authorId: "director", kind: "pitch", title, oneLine: title }).ok);
  }
  const ids = friends.map((f) => f.welcome!.memberId);
  return { partyId, room, friends, ana, ben, cy, ids };
}

/** Every vote a friend was ever sent on cards c1 to c3, as "member:card". */
function seenVotes(f: Friend): Set<string> {
  const seen = new Set<string>();
  const walk = (v: unknown, path: string) => {
    if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${path}/${i}`));
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) walk(x, `${path}/${k}`);
    else {
      const m = /\/cards\/(\d+)\/votes\/([^/]+)$/.exec(path);
      if (m) seen.add(`${m[2]}:c${Number(m[1]) + 1}`);
    }
  };
  for (const s of f.states as { full?: { cards: { votes: Record<string, number> }[] }; patch?: { path: string; value?: unknown }[] }[]) {
    if (s.full) s.full.cards.forEach((c, i) => Object.keys(c.votes).forEach((m) => seen.add(`${m}:c${i + 1}`)));
    for (const op of s.patch ?? []) walk(op.value, op.path);
  }
  return seen;
}

test("hidden votes: no patch carries another member's pick until the reveal; everyone done reveals; the tally keeps the tie rules", async () => {
  const config = await testConfig();
  const app = createPartyServer(config);
  await app.listen();
  const base = `http://127.0.0.1:${config.port}`;
  const ws = `ws://127.0.0.1:${config.port}`;
  let friends: Friend[] = [];
  try {
    const p = await party(app, base, ws);
    friends = p.friends;
    const [anaId, benId] = p.ids;
    assert.ok(p.room.act("startVote", { id: "v1", kind: "pitches", options: ["c1", "c2", "c3"], perPersonVotes: 1, seconds: 60, now: NOW }).ok);
    await until(() => friends.every((f) => f.board?.vote?.status === "open"), "the vote is open everywhere");

    p.ana.send({ type: "vote", cardId: "c2", value: 1 });
    p.ben.send({ type: "vote", cardId: "c1", value: 1 });
    await until(() => p.cy.board?.vote?.done.length === 2, "Cy sees 2 of 3 done");
    // Cy sees that two are done, never what they picked; each sees only their own pick.
    assert.deepEqual(p.cy.board!.cards.map((c) => c.votes), [{}, {}, {}]);
    assert.deepEqual(p.ana.board!.cards.map((c) => c.votes), [{}, { [anaId]: 1 }, {}]);
    assert.deepEqual(p.ben.board!.cards.map((c) => c.votes), [{ [benId]: 1 }, {}, {}]);
    assert.deepEqual(seenVotes(p.cy), new Set(), "no state message to Cy carried a pick");
    assert.deepEqual(seenVotes(p.ana), new Set([`${anaId}:c2`]));
    // A reload during the vote gets a full state that is hidden too.
    const cy2 = await (await Friend.join(ws, p.partyId, { name: "Cy", memberToken: p.cy.welcome!.memberToken })).ready();
    friends.push(cy2);
    assert.deepEqual(cy2.board!.cards.map((c) => c.votes), [{}, {}, {}]);
    // Everyone has the same seq: an empty patch keeps numbering in step.
    assert.ok(friends.every((f) => f.gaps === 0), "no seq gaps");

    // Cy taps I'm done without picking: everyone is done, the votes are revealed.
    p.cy.send({ type: "vote-done" });
    await until(() => friends.every((f) => f.board?.vote?.status === "revealed"), "revealed everywhere");
    assert.equal(p.cy.board!.vote!.endedBy, "all-done");
    assert.deepEqual(p.cy.board!.cards.map((c) => c.votes), [{ [benId]: 1 }, { [anaId]: 1 }, {}], "after the reveal everyone sees every pick");
    assert.ok(seenVotes(p.cy).has(`${anaId}:c2`));

    // The tally after the reveal is the unchanged T-09 one: a 1-1 tie in round 1 is a runoff.
    const t = p.room.act("tally", { cardIds: ["c1", "c2", "c3"] });
    assert.ok(t.ok && t.events[0].type === "tally" && t.events[0].outcome.kind === "runoff");
    await until(() => p.ana.board?.vote?.result?.kind === "runoff", "the runoff result reaches the clients");
    assert.deepEqual(p.ana.board!.vote!.result!.cardIds, ["c1", "c2"]);
    assert.equal(friends.reduce((n, f) => n + f.invalid.length, 0), 0, "every server message is protocol-valid");
  } finally {
    for (const f of friends) await f.room.leave().catch(() => undefined);
    await app.close();
  }
});

test("the host's reveal and the timer end a vote; a friend cannot reveal", async () => {
  const config = await testConfig();
  const app = createPartyServer(config);
  await app.listen();
  const base = `http://127.0.0.1:${config.port}`;
  const ws = `ws://127.0.0.1:${config.port}`;
  let friends: Friend[] = [];
  try {
    const p = await party(app, base, ws);
    friends = p.friends;
    assert.ok(p.room.act("startVote", { id: "v1", kind: "pitches", options: ["c1", "c2"], seconds: 60, now: NOW }).ok);
    await until(() => p.ben.board?.vote?.status === "open", "open");
    p.ben.send({ type: "vote-reveal" });
    await p.ben.lastNotice("not-allowed");
    p.ana.send({ type: "vote-reveal" });
    await until(() => friends.every((f) => f.board?.vote?.endedBy === "host"), "the host revealed");

    assert.ok(p.room.act("startVote", { id: "v2", kind: "pitches", options: ["c1", "c3"], seconds: 30, now: NOW }).ok);
    await until(() => p.cy.board?.vote?.id === "v2", "a second vote");
    p.cy.send({ type: "vote", cardId: "c3", value: 1 });
    await until(() => p.ana.board?.vote?.done.length === 1, "Cy is done");
    assert.deepEqual(p.ana.board!.cards[2].votes, {}, "still hidden from Ana");
    assert.ok(p.room.act("endVote", { now: NOW + 29_000 }).ok);
    assert.equal(p.room.party.state.vote?.status, "open", "the timer has not run out");
    assert.ok(p.room.act("endVote", { now: NOW + 30_000 }).ok);
    await until(() => friends.every((f) => f.board?.vote?.endedBy === "timer"), "time ran out");
    assert.deepEqual(p.ana.board!.cards[2].votes, { [p.ids[2]]: 1 });
    assert.equal(friends.reduce((n, f) => n + f.invalid.length + f.gaps, 0), 0);
  } finally {
    for (const f of friends) await f.room.leave().catch(() => undefined);
    await app.close();
  }
});

/** A gateway holding a hidden style question, like the Producer's artStyle step. */
class StyleGateway implements BuddyGateway {
  link?: PartyLink;
  votes: Record<string, string> = {};
  revealedBy?: string;
  attach(link: PartyLink): void {
    this.link = link;
  }
  onMemberJoined(): void {}
  onChat(): void {}
  say(): void {}
  routes(msg: ClientMessage): boolean {
    return msg.type === "realize-vote" || msg.type === "vote-reveal";
  }
  onClientMessage(memberId: string, msg: ClientMessage): void {
    if (msg.type === "realize-vote") this.votes[memberId] = msg.answer;
    if (msg.type === "vote-reveal") this.revealedBy = memberId;
    this.link?.sessionChanged?.();
  }
  session(): Session {
    if (this.revealedBy) return { stage: "questions", answers: [{ step: "artStyle", label: "Ink", how: "votes", value: "s1", counts: { s1: 2, s2: 1 } }] };
    return {
      stage: "questions",
      question: { step: "artStyle", text: "Pick a look", options: [{ id: "s1", label: "Ink" }, { id: "s2", label: "Pastel" }], recommended: "s1", deadline: NOW + 60_000, votes: { ...this.votes }, hidden: true, voted: Object.keys(this.votes) },
    };
  }
}

test("the hidden style question: each member sees only their own vote and who voted; the host's reveal goes to the agents", async () => {
  const config = await testConfig();
  const gw = new StyleGateway();
  const app = createPartyServer(config, { buddies: () => gw });
  await app.listen();
  const base = `http://127.0.0.1:${config.port}`;
  const ws = `ws://127.0.0.1:${config.port}`;
  let friends: Friend[] = [];
  try {
    const p = await party(app, base, ws);
    friends = p.friends;
    const [anaId, benId] = p.ids;
    p.ana.send({ type: "realize-vote", answer: "s2" });
    p.ben.send({ type: "realize-vote", answer: "s1" });
    await until(() => p.cy.session?.question?.voted?.length === 2, "Cy sees 2 voted");
    assert.deepEqual(p.cy.session!.question!.votes, {});
    await until(() => Object.keys(p.ana.session?.question?.votes ?? {}).length === 1 && p.ben.session?.question?.voted?.length === 2, "own votes");
    assert.deepEqual(p.ana.session!.question!.votes, { [anaId]: "s2" });
    assert.deepEqual(p.ben.session!.question!.votes, { [benId]: "s1" });
    // No Board vote is open, so the host's reveal goes to the agents.
    p.ana.send({ type: "vote-reveal" });
    await until(() => gw.revealedBy === anaId, "the agents got the reveal");
    await until(() => p.cy.session?.answers?.[0]?.counts?.s1 === 2, "the counts arrive with the answer");
  } finally {
    for (const f of friends) await f.room.leave().catch(() => undefined);
    await app.close();
  }
});
