/**
 * T-31 on the real party server: /safety is mounted on the party database
 * with T-27 accounts, the host sets the party's content level with the real
 * host token, buddies read it, admin routes are closed to non-admins, and
 * the fake-models classifier plus T-06's IP guard gate a publish ($0).
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createPartyServer, type PartyServer } from "../src/server.ts";
import { postJson, testConfig } from "./helpers.ts";
import { Browser } from "../../auth/tests/helpers.ts";
import { AuthStore } from "../../auth/src/index.ts";
import { SafetyStore } from "../../safety/src/index.ts";
import { safetyClassifier } from "../src/safety.ts";

let app: PartyServer;
let base = "";
const hidden: string[] = [];

before(async () => {
  const config = await testConfig({ adminIds: [], models: "fake" });
  app = createPartyServer(config, {
    games: null,
    moderation: { gallery: { setHidden: (id, h) => void hidden.push(`${id}:${h}`), unpublish: () => undefined }, describe: (id) => (id === "glow-garden" ? { title: "Glow Garden", ownerAccountIds: [] } : undefined) },
  });
  await app.listen();
  base = `http://127.0.0.1:${config.port}`;
});
after(async () => app?.close());

test("the host sets the party's content level; members can't; the agents' store sees it", async () => {
  const p = (await postJson(base, "/parties", { hostName: "Hana" })).json;
  const put = (token: string, level: string) =>
    fetch(`${base}/safety/levels/party/${p.partyId}`, { method: "PUT", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ level }) });
  assert.equal((await put("wrong", "mature")).status, 403);
  assert.equal((await put(p.hostToken, "teen")).status, 200);
  assert.equal((await fetch(`${base}/safety/levels/party/${p.partyId}`).then((r) => r.json())).level, "teen");
  // PartyAgents reads the same table for buddies and image prompts.
  assert.equal(new SafetyStore(app.store.sqlite as never).partyLevel(p.partyId), "teen");
  assert.equal(app.safety.partyLevel(p.partyId), "teen");
});

test("admin routes on the real server: 401 signed out, 403 signed in, 200 once the id is an admin", async () => {
  const b = new Browser(base);
  assert.equal((await b.req("GET", "/safety/admin/queue")).status, 401);
  const reg = await b.register("Mike");
  assert.equal(reg.status, 201);
  assert.equal((await b.req("GET", "/safety/admin/queue")).status, 403);
  assert.equal((await b.req("POST", "/safety/admin/games/glow-garden/hide", {})).status, 403);
  new AuthStore(app.store.sqlite as never).syncAdmins([reg.json.account.id]);
  assert.equal((await b.req("GET", "/safety/admin/queue")).status, 200);
  assert.equal((await b.req("POST", "/safety/admin/games/glow-garden/hide", { note: "check" })).status, 200);
  assert.deepEqual(hidden, ["glow-garden:true"]);
  const audit = (await b.req("GET", "/safety/admin/audit")).json;
  assert.equal(audit.entries[0].action, "hide");
  assert.equal(audit.intact, true);
  // Reports on the real server: unknown games are 404, known ones are filed.
  assert.equal((await b.req("POST", "/safety/reports", { gameId: "nope", reason: "other", text: "" })).status, 404);
  assert.equal((await b.req("POST", "/safety/reports", { gameId: "glow-garden", reason: "other", text: "odd" })).status, 201);
});

test("publish checks on the server: fake models pass a clean game, the IP guard still blocks a named one; no models fail closed", async () => {
  const input = { gameId: "glow-garden", version: "bp-v1", title: "Glow Garden", pitch: "Grow glowing mushrooms.", tags: [], contentLevel: "everyone" as const, files: [], read: () => undefined, publisherId: "a_hana" };
  assert.equal((await app.safety.checks.run(input)).pass, true);
  const named = await app.safety.checks.run({ ...input, title: "Minecraft Garden" });
  assert.equal(named.pass, false);
  assert.equal(named.issues[0]!.category, "ip");
  const none = safetyClassifier("none");
  await assert.rejects((none as { text: (x: unknown[]) => Promise<unknown> }).text([{ id: "t1", where: "title", text: "x" }]), /ANTHROPIC_API_KEY/);
  assert.equal(typeof safetyClassifier("live"), "function", "live makes one classifier per publish");
});
