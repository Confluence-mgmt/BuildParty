/** The Discord AuthProvider: off without credentials, full flow against a mocked OAuth server. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import express from "express";
import { Browser, startApp, type TestApp } from "./helpers.ts";
import { DiscordProvider, providersFromEnv } from "../src/index.ts";

test("without DISCORD_CLIENT_ID and DISCORD_CLIENT_SECRET Discord is skipped", async () => {
  assert.deepEqual(providersFromEnv({}), []);
  assert.deepEqual(providersFromEnv({ DISCORD_CLIENT_ID: "123" }), []);
  assert.deepEqual(providersFromEnv({ DISCORD_CLIENT_SECRET: "s" }), []);
  assert.deepEqual(providersFromEnv({ DISCORD_CLIENT_ID: "123", DISCORD_CLIENT_SECRET: "s" }).map((p) => p.id), ["discord"]);
  const app = await startApp({ providers: providersFromEnv({}) });
  try {
    const b = new Browser(app.base);
    assert.deepEqual((await b.req("GET", "/auth/providers")).json.providers, [{ id: "passkey", label: "Passkey" }]);
    assert.equal((await b.req("GET", "/auth/oauth/discord/start")).status, 404);
    assert.equal((await b.req("GET", "/auth/oauth/discord/callback?code=x&state=y")).status, 404);
  } finally {
    await app.close();
  }
});

// ------------------------------------------------------- mocked Discord

let mock: Server;
let mockBase = "";
const seen: { tokenBodies: URLSearchParams[]; auth: string[] } = { tokenBodies: [], auth: [] };
let users: Record<string, { id: string; username: string; global_name: string | null; avatar: string | null }> = {};
let t: TestApp;
/** T-26d: an app that holds at most one signed-in OAuth flow at a time. */
let small: TestApp;

before(async () => {
  const m = express();
  m.post("/api/oauth2/token", express.urlencoded({ extended: false }), (req, res) => {
    seen.tokenBodies.push(new URLSearchParams(req.body as Record<string, string>));
    seen.auth.push(req.get("authorization") ?? "");
    const code = String((req.body as Record<string, string>).code);
    if (!users[code]) return void res.status(400).json({ error: "invalid_grant" });
    res.json({ access_token: `at-${code}`, token_type: "Bearer", scope: "identify" });
  });
  m.get("/api/users/@me", (req, res) => {
    const code = (req.get("authorization") ?? "").replace("Bearer at-", "");
    const u = users[code];
    if (!u) return void res.status(401).json({ message: "401: Unauthorized" });
    res.json(u);
  });
  mock = await new Promise((r) => {
    const s = m.listen(0, "127.0.0.1", () => r(s));
  });
  mockBase = `http://127.0.0.1:${(mock.address() as AddressInfo).port}`;
  const discord = new DiscordProvider({ clientId: "111", clientSecret: "shh", apiBase: `${mockBase}/api`, authorizeBase: `${mockBase}/authorize` });
  t = await startApp({ providers: [discord] });
  small = await startApp({ providers: [discord], oauthLinksMax: 1 });
});
after(async () => {
  await t.close();
  await small.close();
  await new Promise<void>((r) => mock.close(() => r()));
});

async function discordSignIn(b: Browser, code: string, tamper?: (state: string) => string) {
  const start = await b.req("GET", "/auth/oauth/discord/start");
  assert.equal(start.status, 302);
  const loc = new URL(start.headers.get("location")!);
  assert.equal(loc.origin + loc.pathname, `${mockBase}/authorize`);
  assert.equal(loc.searchParams.get("client_id"), "111");
  assert.equal(loc.searchParams.get("scope"), "identify");
  assert.equal(loc.searchParams.get("redirect_uri"), `${t.base}/auth/oauth/discord/callback`);
  const state = loc.searchParams.get("state")!;
  assert.ok(state.length >= 40);
  return b.req("GET", `/auth/oauth/discord/callback?code=${code}&state=${tamper ? tamper(state) : state}`);
}

test("Discord is listed and signs a person in, creating the account once", async () => {
  users = { c1: { id: "80351110224678912", username: "nelly", global_name: "Nelly", avatar: "8342729096ea3675442027381ff50dfe" } };
  const b = new Browser(t.base);
  assert.deepEqual((await b.req("GET", "/auth/providers")).json.providers.map((p: { id: string }) => p.id), ["passkey", "discord"]);
  const cb = await discordSignIn(b, "c1");
  assert.equal(cb.status, 302);
  assert.equal(cb.headers.get("location"), "/me/games");
  assert.equal(seen.auth.at(-1), `Basic ${Buffer.from("111:shh").toString("base64")}`);
  assert.equal(seen.tokenBodies.at(-1)!.get("grant_type"), "authorization_code");
  const me = (await b.req("GET", "/auth/me")).json.account;
  assert.equal(me.displayName, "Nelly");
  assert.equal(me.avatarUrl, "https://cdn.discordapp.com/avatars/80351110224678912/8342729096ea3675442027381ff50dfe.png");
  assert.deepEqual(me.linked, ["discord"]);
  // Second sign-in, other browser: same account.
  const other = new Browser(t.base);
  await discordSignIn(other, "c1");
  assert.equal((await other.req("GET", "/auth/me")).json.account.id, me.id);
});

test("a signed-in passkey account links Discord instead of making a second account", async () => {
  users = { c2: { id: "222", username: "pk", global_name: null, avatar: null } };
  const b = new Browser(t.base);
  const reg = await b.register("Passkey person");
  await discordSignIn(b, "c2");
  const me = (await b.req("GET", "/auth/me")).json.account;
  assert.equal(me.id, reg.json.account.id);
  assert.deepEqual(me.linked, ["discord"]);
});

test("T-26d: linking still adds to the signed-in account when the callback arrives without the Strict session cookie", async () => {
  users = { c2b: { id: "2222", username: "pk2", global_name: null, avatar: null } };
  const b = new Browser(t.base);
  const reg = await b.register("Strict person");
  const oldSession = b.cookies.get("bp_session")!;
  const start = await b.req("GET", "/auth/oauth/discord/start");
  const state = new URL(start.headers.get("location")!).searchParams.get("state")!;
  // What a browser does with a SameSite=Strict cookie on the provider's cross-site redirect back.
  b.cookies.delete("bp_session");
  const cb = await b.req("GET", `/auth/oauth/discord/callback?code=c2b&state=${state}`);
  assert.equal(cb.status, 302);
  const me = (await b.req("GET", "/auth/me")).json.account;
  assert.equal(me.id, reg.json.account.id, "the same account, not a second one");
  assert.deepEqual(me.linked, ["discord"]);
  // The session that started the flow is ended (no fixation), the new one works.
  const stale = new Browser(t.base);
  stale.cookies.set("bp_session", oldSession);
  assert.equal((await stale.req("GET", "/auth/me")).json.account, null);
});

test("T-26d: one flow per session, and a full table refuses to start instead of signing into a new account", async () => {
  const a = new Browser(small.base);
  await a.register("First");
  // The same session starting again replaces its own entry (it cannot fill the table).
  assert.equal((await a.req("GET", "/auth/oauth/discord/start")).status, 302);
  assert.equal((await a.req("GET", "/auth/oauth/discord/start")).status, 302);
  // Another signed-in person finds it full: refused, nothing linked or created.
  const b = new Browser(small.base);
  const reg = await b.register("Second");
  const r = await b.req("GET", "/auth/oauth/discord/start");
  assert.equal(r.status, 503);
  assert.equal((await b.req("GET", "/auth/me")).json.account.id, reg.json.account.id);
  // Signed-out sign-in needs no entry and still starts.
  assert.equal((await new Browser(small.base).req("GET", "/auth/oauth/discord/start")).status, 302);
});

test("a wrong or missing state is refused (no login CSRF)", async () => {
  users = { c3: { id: "333", username: "x", global_name: "X", avatar: null } };
  const b = new Browser(t.base);
  const r = await discordSignIn(b, "c3", (s) => s.slice(1) + "A");
  assert.equal(r.status, 400);
  assert.equal((await b.req("GET", "/auth/me")).json.account, null);
  const fresh = new Browser(t.base);
  assert.equal((await fresh.req("GET", "/auth/oauth/discord/callback?code=c3&state=whatever")).status, 400);
});

test("a failed token exchange signs nobody in", async () => {
  users = {};
  const b = new Browser(t.base);
  const r = await discordSignIn(b, "nope");
  assert.equal(r.status, 502);
  assert.equal((await b.req("GET", "/auth/me")).json.account, null);
});
