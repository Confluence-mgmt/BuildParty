/**
 * UI-4: the ready-check through a real party room with no agents attached
 * (the Board path): "I'm in" (ready) and Lock it in (lock-plan) in every mode.
 * The agents' path (RealizeSession.lockPlan) runs in party-flow.test.ts and
 * server/agents/producer/tests/ready-check.test.ts.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { PartyMode } from "@buildparty/protocol";
import { createPartyServer } from "../src/server.ts";
import { WS_MESSAGES } from "../src/limits.ts";
import { Friend, postJson, testConfig, until } from "./helpers.ts";

async function threeFriends(mode: PartyMode) {
  const config = await testConfig({ models: "none" });
  const base = `http://127.0.0.1:${config.port}`;
  const ws = `ws://127.0.0.1:${config.port}`;
  const app = createPartyServer(config);
  await app.listen();
  const created = await postJson(base, "/parties", { hostName: "Ana", budgetUsd: 5, mode });
  const { partyId, hostToken, inviteToken } = created.json;
  const ana = await (await Friend.join(ws, partyId, { name: "Ana", hostToken })).ready();
  const ben = await (await Friend.join(ws, partyId, { name: "Ben", inviteToken })).ready();
  const cy = await (await Friend.join(ws, partyId, { name: "Cy", inviteToken })).ready();
  const friends = [ana, ben, cy];
  await until(() => friends.every((f) => f.board?.members.length === 3), "3 members");
  const room = (await app.ensureRoom(partyId))!;
  if (mode === "leader") ana.send({ type: "set-mode", mode: "leader", leaderId: ben.welcome!.memberId });
  await until(() => ana.board!.party.mode === mode, "mode set");
  assert.ok(room.act("proposeTasks", {
    lanes: [{ id: "world", name: "World" }],
    tasks: [{ id: "t1", laneId: "world", title: "Island", acceptance: ["an island exists"], agent: "worker" }],
  }).ok);
  await until(() => friends.every((f) => f.board?.tasks.length === 1), "plan everywhere");
  const close = async () => {
    for (const f of friends) await f.room.leave(true).catch(() => {});
    await app.close();
  };
  return { ana, ben, cy, friends, close };
}

test("ready and lock-plan have rate-limit entries", () => {
  assert.ok(WS_MESSAGES.ready && WS_MESSAGES["lock-plan"]);
});

test("everyone mode: I'm in everywhere, the host locks only once everyone is in", async () => {
  const { ana, ben, cy, friends, close } = await threeFriends("everyone");
  try {
    ana.send({ type: "lock-plan" });
    assert.match((await ana.lastNotice("not-ready")).text, /Ben, Cy/);
    ben.send({ type: "ready", ready: true });
    await until(() => friends.every((f) => f.board!.party.ready?.includes(ben.welcome!.memberId)), "Ben's tick everywhere");
    ben.send({ type: "lock-plan" });
    await ben.lastNotice("not-allowed");
    cy.send({ type: "ready", ready: true });
    cy.send({ type: "ready", ready: false });
    cy.send({ type: "ready", ready: true });
    await until(() => ana.board!.party.ready?.length === 2, "two in");
    assert.equal(ana.board!.party.planApproved, false);
    ana.send({ type: "lock-plan" });
    await until(() => friends.every((f) => f.board!.party.planApproved), "locked in everywhere");
    assert.equal(ana.board!.party.ready?.length, 3);
    cy.send({ type: "ready", ready: false });
    await cy.lastNotice("not-allowed");
  } finally {
    await close();
  }
});

test("leader mode: the leader locks it in at any time", async () => {
  const { ben, cy, friends, close } = await threeFriends("leader");
  try {
    cy.send({ type: "lock-plan" });
    await cy.lastNotice("not-allowed");
    ben.send({ type: "lock-plan" });
    await until(() => friends.every((f) => f.board!.party.planApproved), "the leader locked it in");
  } finally {
    await close();
  }
});

test("inspire mode: the host locks it in at any time", async () => {
  const { ana, ben, friends, close } = await threeFriends("inspire");
  try {
    ben.send({ type: "lock-plan" });
    await ben.lastNotice("not-allowed");
    ana.send({ type: "lock-plan" });
    await until(() => friends.every((f) => f.board!.party.planApproved), "the host locked it in");
  } finally {
    await close();
  }
});
