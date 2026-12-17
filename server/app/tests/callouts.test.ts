/**
 * T-21 call-outs through the real party server with the real agents (fake
 * models, $0): the route checks the token and the body, the caller's buddy
 * asks to confirm, a yes in chat makes a task on the Board, the session lists
 * the call-out with its screenshot, and the screenshot is served.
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
  const root = mkdtempSync(join(tmpdir(), "bp-callouts-"));
  const config = await testConfig({ gamesDir: join(root, "games"), playDir: join(root, "play"), models: "fake" });
  base = `http://127.0.0.1:${config.port}`;
  ws = `ws://127.0.0.1:${config.port}`;
  app = createPartyServer(config, {
    agents: (store) => partyAgents({ config, store, publicUrl: base, log: () => undefined }),
    games: null,
    chatRate: { perSecond: 100, burst: 100 },
    calloutRate: { perSecond: 0.001, burst: 3 },
  });
  await app.listen();
});

after(async () => {
  await app?.close();
});

function post(partyId: string, body: unknown, token?: string) {
  return postJson(base, `/parties/${partyId}/callouts`, body, token ? { authorization: `Bearer ${token}` } : {});
}

test("a call-out from the sheet: confirm, yes, a task on the Board with the screenshot", async () => {
  const created = await postJson(base, "/parties", { hostName: "Ana", budgetUsd: 5 });
  const { partyId, hostToken, inviteToken } = created.json;
  const ana = await (await Friend.join(ws, partyId, { name: "Ana", hostToken })).ready();
  const bo = await (await Friend.join(ws, partyId, { name: "Bo", inviteToken })).ready();
  let session: Session | undefined;
  bo.room.onMessage("session", (m: { session: Session }) => (session = m.session));
  const boToken = bo.welcome!.memberToken;

  // Who may call out, and what.
  assert.equal((await post(partyId, { text: "x" })).status, 403, "a member token is needed");
  assert.equal((await post(partyId, { text: "x" }, "nope")).status, 403);
  // The token is checked before the (up to 1.5 MB) body is read: a stranger's broken body is a 403, not a 400.
  const raw = await fetch(`${base}/parties/${partyId}/callouts`, { method: "POST", headers: { "content-type": "application/json" }, body: "{" + "x".repeat(100_000) });
  assert.equal(raw.status, 403);
  await raw.arrayBuffer();
  assert.equal((await post("p_nope", { text: "x" }, boToken)).status, 404);
  assert.equal((await post(partyId, { text: "" }, boToken)).status, 400, "text or a chip");
  assert.equal((await post(partyId, { text: "x", screenshot: "data:image/svg+xml;base64,PHN2Zz4=" }, boToken)).status, 400);

  const r = await post(partyId, { text: "the coin is way too big", chips: ["too-big"], objectId: "coin_12_5", label: "coin_12_5", scene: "res://kit/scenes/Coin.tscn", pos: { x: 384, y: 160, z: 0 }, marker: { x: 0.5, y: 0.4 }, screenshot: JPEG }, boToken);
  assert.equal(r.status, 202, JSON.stringify(r.json));
  const c = r.json.callout;
  assert.equal(c.status, "confirming");
  assert.equal(c.memberId, bo.welcome!.memberId);
  assert.equal(c.routedTo, "director", "no lane holds the coin yet");
  assert.match(c.screenshotUrl, new RegExp(`^${base}/callout-shots/${partyId}/co_[a-z0-9]+\\.jpg$`));
  // T-32a: members only: no credential is a 403, the caller's token works.
  const noAuth = await fetch(c.screenshotUrl);
  assert.equal(noAuth.status, 403);
  await noAuth.arrayBuffer();
  const shot = await fetch(c.screenshotUrl, { headers: { authorization: `Bearer ${boToken}` } });
  assert.equal(shot.status, 200);
  assert.equal(shot.headers.get("content-type"), "image/jpeg");
  assert.ok((await shot.arrayBuffer()).byteLength > 0);
  const bad = await fetch(`${base}/callout-shots/${partyId}/..%2Fx.jpg`);
  assert.equal(bad.status, 404);
  await bad.arrayBuffer();

  // Bo's buddy asks; Bo says yes in chat.
  await until(() => bo.buddy.some((b) => b.text === "Make the coin smaller?"), "the confirm line");
  await until(() => session?.callouts?.[0]?.status === "confirming", "the session lists it");
  bo.send({ type: "chat-to-buddy", text: "yes please" });
  const task = await until(() => bo.board?.tasks.find((t) => t.id === `t-${c.id}`), "the call-out task");
  assert.equal(task.laneId, "callouts");
  assert.equal(task.agent, "lane:callouts");
  assert.ok(task.acceptance.some((a) => /smaller/.test(a)));
  assert.equal(bo.board!.lanes.find((l) => l.id === "callouts")?.ownerId, "director");
  const listed = await until(() => (session?.callouts?.[0]?.status === "open" ? session.callouts[0] : undefined), "open in the session");
  assert.equal(listed.taskId, task.id);
  // T-32a: the session carries a signed link (members only, 24 h), which an <img> loads without a header.
  assert.match(listed.screenshotUrl!, new RegExp(`^${c.screenshotUrl.replace(/[.?]/g, "\\$&")}\\?exp=\\d+&sig=[A-Za-z0-9_-]+$`));
  const signed = await fetch(listed.screenshotUrl!);
  assert.equal(signed.status, 200);
  await signed.arrayBuffer();
  assert.ok(bo.buddy.some((b) => /^Got it: .*The Director is on it/.test(b.text)));
  // No game yet: the task waits on the Board for its lane's agent.
  assert.equal(task.status, "todo");
  assert.deepEqual(bo.invalid, [], "every server message fits the protocol");

  // The host's token works too (as the host); the rate limit holds after the burst.
  const h = await post(partyId, { chips: ["broken"] }, hostToken);
  assert.equal(h.status, 202);
  assert.equal(h.json.callout.memberId, ana.welcome!.memberId);
  assert.equal((await post(partyId, { chips: ["broken"] }, boToken)).status, 202);
  assert.equal((await post(partyId, { chips: ["wrong-color"] }, boToken)).status, 202);
  assert.equal((await post(partyId, { chips: ["broken"] }, boToken)).status, 429, "burst of 3 per member");
  await ana.room.leave();
  await bo.room.leave();
});
