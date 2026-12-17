/**
 * T-10 acceptance: three Colyseus clients against a real party server.
 * create, join by invite, vote, claim lanes, drop and reconnect, then a server
 * restart on the same SQLite file with the Board restored.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createPartyServer, type PartyServer } from "../src/server.ts";
import { Friend, postJson, testConfig, until, sleep } from "./helpers.ts";

function strip(s: any) {
  const c = structuredClone(s);
  for (const m of c.members) delete m.connected;
  return c;
}

test("three friends: create, join, vote, claim lane, reconnect, restart", async () => {
  const config = await testConfig({ snapshotEvery: 4 });
  const base = `http://127.0.0.1:${config.port}`;
  const ws = `ws://127.0.0.1:${config.port}`;
  let app: PartyServer = createPartyServer(config);
  await app.listen();
  const friends: Friend[] = [];
  try {
    // --- create
    const health = await fetch(`${base}/health`);
    assert.equal(health.status, 200);
    const created = await postJson(base, "/parties", { hostName: "Ana", budgetUsd: 15 });
    assert.equal(created.status, 201);
    const { partyId, hostToken, inviteToken, inviteUrl } = created.json;
    assert.match(inviteUrl, new RegExp(`/join/${inviteToken}$`));

    // --- join: host by host token, two guests by invite
    const info = await (await fetch(`${base}/invite/${inviteToken}`)).json();
    assert.equal(info.partyId, partyId);
    assert.equal(info.hostName, "Ana");
    const ana = await (await Friend.join(ws, partyId, { name: "Ana", hostToken })).ready();
    const ben = await (await Friend.join(ws, partyId, { name: "Ben", inviteToken, buddy: { name: "Sparky" } })).ready();
    const cy = await (await Friend.join(ws, partyId, { name: "Cy", inviteToken })).ready();
    friends.push(ana, ben, cy);
    assert.equal(ana.welcome!.memberId, created.json.hostMemberId);
    await until(() => friends.every((f) => f.board?.members.length === 3 && f.board.members.every((m) => m.connected)), "3 connected members everywhere");
    assert.equal(ben.me!.buddy.name, "Sparky");
    assert.equal(cy.me!.role, "friend");

    // A wrong credential is refused.
    await assert.rejects(Friend.join(ws, partyId, { name: "Eve", inviteToken: "nope" }));
    await assert.rejects(Friend.join(ws, partyId, { name: "Eve", hostToken: "nope" }));

    // --- agents put pitches and a plan on the Board (Director/buddies do this in T-12/T-13)
    const room = (await app.ensureRoom(partyId))!;
    assert.ok(room.act("addCard", { id: "c1", authorId: ben.welcome!.memberId, kind: "pitch", title: "Slime farm", oneLine: "Grow slimes" }).ok);
    assert.ok(room.act("addCard", { id: "c2", authorId: "director", kind: "pitch", title: "Space golf", oneLine: "Golf on asteroids" }).ok);
    assert.ok(room.act("proposeTasks", {
      lanes: [{ id: "world", name: "World" }, { id: "combat", name: "Combat" }],
      tasks: [{ id: "t1", laneId: "world", title: "Island", acceptance: ["an island exists"], agent: "worker" }],
    }).ok);

    // --- vote (and change a vote)
    ana.send({ type: "start-phase", phase: "ideate" });
    ana.send({ type: "vote", cardId: "c1", value: 1 });
    ben.send({ type: "vote", cardId: "c1", value: 1 });
    cy.send({ type: "vote", cardId: "c2", value: 1 });
    cy.send({ type: "vote", cardId: "c2", value: -1 });
    await until(() => friends.every((f) => f.board?.cards.find((c) => c.id === "c2")?.votes[cy.welcome!.memberId] === -1 && Object.keys(f.board.cards[0].votes).length === 2), "votes everywhere");
    // Invalid input and a not-allowed action come back as notices, not state changes.
    cy.send({ type: "vote", cardId: "nope", value: 1 });
    assert.equal((await cy.lastNotice("unknown-card")).level, "warn");
    ben.send({ type: "approve-plan" });
    await ben.lastNotice("not-allowed");
    cy.room.send("vote", { v: 1, type: "vote", cardId: "c1", value: 7 });
    await cy.lastNotice("invalid-input");

    // --- claim lanes: second claimant of the same lane gets lane-taken
    ben.send({ type: "claim-lane", laneId: "world" });
    await until(() => friends.every((f) => f.board?.lanes.find((l) => l.id === "world")?.ownerId === ben.welcome!.memberId), "ben owns world");
    cy.send({ type: "claim-lane", laneId: "world" });
    await cy.lastNotice("lane-taken");
    cy.send({ type: "claim-lane", laneId: "combat" });
    ana.send({ type: "approve-plan" });
    await until(() => friends.every((f) => f.board?.party.planApproved && f.board.lanes.find((l) => l.id === "combat")?.ownerId === cy.welcome!.memberId), "plan approved, cy owns combat");

    // --- buddy chat: only my connection hears my buddy
    ben.send({ type: "chat-to-buddy", text: "make it cozy" });
    await until(() => ben.buddy.find((b) => b.text.includes("make it cozy")), "ben's buddy answers");
    await sleep(100);
    assert.equal(ana.buddy.filter((b) => b.memberId === ben.welcome!.memberId).length, 0);

    // --- every client's mirrored Board equals the server's, patch by patch, with no seq gaps
    await until(() => friends.every((f) => JSON.stringify(f.board) === JSON.stringify(room.party.state)), "clients converge");
    for (const f of friends) {
      assert.equal(f.gaps, 0);
      assert.deepEqual(f.invalid, []);
    }

    // --- disconnect (no consent) and reconnect with the Colyseus token: same member
    const cyId = cy.welcome!.memberId;
    const token = cy.room.reconnectionToken;
    await cy.room.leave(false);
    await until(() => ana.board!.members.find((m) => m.id === cyId)?.connected === false, "cy shown disconnected");
    const cy2 = await Friend.reconnect(ws, token);
    friends[2] = cy2;
    await until(() => cy2.board && ana.board!.members.find((m) => m.id === cyId)?.connected === true, "cy back");
    assert.equal(cy2.room.sessionId, cy.room.sessionId);
    assert.equal(cy2.board!.lanes.find((l) => l.id === "combat")?.ownerId, cyId);

    // --- restart: close everything, boot a new server on the same database
    const before = strip(room.party.state);
    const tokens = friends.map((f) => f.welcome?.memberToken ?? cy.welcome!.memberToken);
    for (const f of friends) await f.room.leave(true).catch(() => {});
    friends.length = 0;
    await app.close();
    app = createPartyServer(config);
    await app.listen();
    const restored = await (await Friend.join(ws, partyId, { name: "Ben", memberToken: tokens[1] })).ready();
    friends.push(restored);
    assert.equal(restored.welcome!.memberId, ben.welcome!.memberId);
    assert.deepEqual(strip(restored.board), before);
    assert.deepEqual(restored.board!.members.filter((m) => m.connected).map((m) => m.id), [ben.welcome!.memberId]);
    // The old invite still works after the restart, and the Board keeps going.
    const dee = await (await Friend.join(ws, partyId, { name: "Dee", inviteToken })).ready();
    friends.push(dee);
    assert.equal(dee.board!.members.length, 4);
    dee.send({ type: "vote", cardId: "c2", value: 1 });
    await until(() => restored.board!.cards.find((c) => c.id === "c2")!.votes[dee.welcome!.memberId] === 1, "vote after restart");
  } finally {
    for (const f of friends) await f.room.leave(true).catch(() => {});
    await app.close();
  }
});
