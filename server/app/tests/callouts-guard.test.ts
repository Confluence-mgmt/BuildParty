/**
 * T-24c: the call-out route's guards, through the real party server with the
 * real agents (fake models, $0). These were one-off checks in T-21's review;
 * now they are tests:
 * - party B's member token and host token cannot post a call-out to party A (403);
 * - a 1.6 MB body with a valid token is refused as too large (413);
 * - a screenshot that is not a real JPEG or PNG is refused with 400 and a clear
 *   error, and no call-out is made (before T-24c it was dropped and the call-out
 *   accepted without it).
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Session } from "@buildparty/protocol";
import { partyAgents } from "../src/agents.ts";
import { createPartyServer, type PartyServer } from "../src/server.ts";
import { Friend, postJson, testConfig, until } from "./helpers.ts";

// A 1x1 JPEG.
const JPEG =
  "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=";

let app: PartyServer;
let base = "";
let ws = "";

before(async () => {
  const root = mkdtempSync(join(tmpdir(), "bp-callouts-guard-"));
  const config = await testConfig({ gamesDir: join(root, "games"), playDir: join(root, "play"), models: "fake" });
  base = `http://127.0.0.1:${config.port}`;
  ws = `ws://127.0.0.1:${config.port}`;
  app = createPartyServer(config, {
    agents: (store) => partyAgents({ config, store, publicUrl: base, log: () => undefined }),
    games: null,
    chatRate: { perSecond: 100, burst: 100 },
    calloutRate: { perSecond: 100, burst: 100 },
  });
  await app.listen();
});

after(async () => {
  await app?.close();
});

function post(partyId: string, body: unknown, token?: string) {
  return postJson(base, `/parties/${partyId}/callouts`, body, token ? { authorization: `Bearer ${token}` } : {});
}

/** A party with its host (Ana or Cy) and one friend in the room. */
async function party(host: string, friend: string) {
  const created = await postJson(base, "/parties", { hostName: host, budgetUsd: 5 });
  const { partyId, hostToken, inviteToken } = created.json;
  const h = await (await Friend.join(ws, partyId, { name: host, hostToken })).ready();
  const f = await (await Friend.join(ws, partyId, { name: friend, inviteToken })).ready();
  return { partyId, hostToken: hostToken as string, memberToken: f.welcome!.memberToken as string, host: h, friend: f };
}

test("party B's member token and host token cannot post a call-out to party A", async () => {
  const a = await party("Ana", "Bo");
  const b = await party("Cy", "Di");
  let session: Session | undefined;
  a.friend.room.onMessage("session", (m: { session: Session }) => (session = m.session));
  try {
    for (const [who, token] of [["B's member", b.memberToken], ["B's host", b.hostToken]] as const) {
      const r = await post(a.partyId, { text: "the coin is too big", screenshot: JPEG }, token);
      assert.equal(r.status, 403, `${who} token on party A`);
      assert.match(r.json.error, /member token required/);
    }
    // The same tokens still work on their own party, and A's own token on A.
    assert.equal((await post(b.partyId, { chips: ["broken"] }, b.memberToken)).status, 202);
    assert.equal((await post(b.partyId, { chips: ["broken"] }, b.hostToken)).status, 202);
    assert.equal((await post(a.partyId, { chips: ["broken"] }, a.memberToken)).status, 202);
    await until(() => (session?.callouts?.length ?? 0) > 0, "A's session lists its call-out");
    assert.equal(session!.callouts!.length, 1, "party A has only its own call-out");
  } finally {
    for (const f of [a.host, a.friend, b.host, b.friend]) await f.room.leave();
  }
});

test("a 1.6 MB body with a valid token is refused as too large (413)", async () => {
  const a = await party("Ana", "Bo");
  try {
    const body = JSON.stringify({ text: "x".repeat(1_600_000) });
    assert.ok(body.length >= 1_600_000);
    const r = await fetch(`${base}/parties/${a.partyId}/callouts`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${a.memberToken}` },
      body,
    });
    assert.equal(r.status, 413);
    // The server is fine afterwards.
    assert.equal((await post(a.partyId, { chips: ["broken"] }, a.memberToken)).status, 202);
  } finally {
    await a.host.room.leave();
    await a.friend.room.leave();
  }
});

test("a screenshot that is not a real image is refused with 400 and no call-out is made", async () => {
  const a = await party("Ana", "Bo");
  let session: Session | undefined;
  a.friend.room.onMessage("session", (m: { session: Session }) => (session = m.session));
  try {
    const fakes = [
      "data:image/png;base64,PHN2Zz48L3N2Zz4=", // an SVG claiming to be a PNG
      `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00]).toString("base64")}`, // JPEG magic, no frame
      `data:image/png;base64,${Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]).toString("base64")}`, // PNG magic, junk
    ];
    for (const screenshot of fakes) {
      const r = await post(a.partyId, { text: "the coin is too big", screenshot }, a.memberToken);
      assert.equal(r.status, 400, screenshot.slice(0, 40));
      assert.equal(r.json.code, "bad-screenshot");
      assert.match(r.json.error, /screenshot is not a real JPEG or PNG image/);
    }
    // A real one still goes through, and it is the only call-out.
    const ok = await post(a.partyId, { text: "the coin is too big", screenshot: JPEG }, a.memberToken);
    assert.equal(ok.status, 202);
    assert.match(ok.json.callout.screenshotUrl, /\.jpg$/);
    await until(() => (session?.callouts?.length ?? 0) > 0, "the session lists the call-out");
    assert.equal(session!.callouts!.length, 1);
  } finally {
    await a.host.room.leave();
    await a.friend.room.leave();
  }
});
