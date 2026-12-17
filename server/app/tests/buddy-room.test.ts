/**
 * T-15 item 7: T-12's buddy against a real PartyRoom (not the buddy's fake
 * Board). Two friends join a real party server whose gateway is the BuddyHub;
 * the buddy greets, interviews, asks consent, and the pitch card it posts
 * through the room's PartyLink reaches every client as a state patch.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { BuddyHub, InMemoryStore } from "../../agents/buddy/src/index.ts";
import { createPartyServer } from "../src/server.ts";
import { Friend, postJson, testConfig, until } from "./helpers.ts";

test("the real buddy runs inside a real PartyRoom: greeting, interview, consent, card on everyone's Board", async () => {
  const config = await testConfig();
  const base = `http://127.0.0.1:${config.port}`;
  const ws = `ws://127.0.0.1:${config.port}`;
  const store = new InMemoryStore();
  const hubs: BuddyHub[] = [];
  const app = createPartyServer(config, {
    buddies: () => {
      const hub = new BuddyHub({ store });
      hubs.push(hub);
      return hub;
    },
    chatRate: { perSecond: 100, burst: 100 },
  });
  await app.listen();
  const friends: Friend[] = [];
  try {
    const created = await postJson(base, "/parties", { hostName: "Ana", budgetUsd: 10 });
    const { partyId, hostToken, inviteToken } = created.json;
    const ana = await (await Friend.join(ws, partyId, { name: "Ana", hostToken })).ready();
    const ben = await (await Friend.join(ws, partyId, { name: "Ben", inviteToken })).ready();
    friends.push(ana, ben);
    const anaId = ana.welcome!.memberId;

    // The buddy greets its own friend only.
    await until(() => ana.buddy.length > 0, "Ana's buddy greets her");
    assert.ok(ana.buddy.every((b) => b.memberId === anaId), "Ana only hears her own buddy");
    await until(() => ben.buddy.some((b) => b.memberId === ben.welcome!.memberId), "Ben's buddy greets him");

    // Interview through chat-to-buddy, as the client sends it (version 1 messages still work).
    const say = async (text: string) => {
      const n = ana.buddy.length;
      ana.send({ type: "chat-to-buddy", text });
      await until(() => ana.buddy.length > n, `a buddy answer to "${text}"`);
    };
    for (const t of ["racing games", "A cozy game where you grow glowing mushrooms in a cave", "ok", "ok", "ok"]) await say(t);
    await until(() => ana.buddy.at(-1)!.text.match(/May I post/), "the consent question");
    assert.equal(ana.board!.cards.length, 0, "nothing is posted before a yes");

    await say("yes");
    const card = await until(() => ben.board?.cards.find((c) => c.authorId === anaId && c.kind === "pitch"), "Ana's pitch on Ben's Board");
    assert.ok(card.links, "the buddy writes typed links (protocol 2)");
    assert.deepEqual(ana.board!.cards, ben.board!.cards, "both clients mirror the same Board");
    assert.equal(ana.invalid.length + ben.invalid.length, 0, "every server message is protocol-valid");

    // Memory went through the store, keyed by member.
    await hubs[0].idle();
    const rec = await store.load(anaId);
    assert.ok(rec?.data.posted.includes(card.id), "the buddy remembers what it posted");
  } finally {
    for (const f of friends) await f.room.leave().catch(() => undefined);
    await app.close();
  }
});
