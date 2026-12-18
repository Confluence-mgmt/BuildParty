/** Passkey accounts: register, sign in, several devices, sessions, avatars, storage. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Browser, startApp, type TestApp } from "./helpers.ts";
import { SoftKey } from "./softkey.ts";
import { accounts, accountMembers, oauthIdentities, passkeys, sessions } from "../src/store.ts";

let t: TestApp;
before(async () => {
  t = await startApp();
});
after(async () => t.close());

test("a new passkey makes an account and signs in with a safe cookie", async () => {
  const b = new Browser(t.base);
  const r = await b.register("Ana");
  assert.equal(r.status, 201, JSON.stringify(r.json));
  assert.match(r.json.account.id, /^a_[A-Za-z0-9]{16}$/);
  assert.equal(r.json.account.displayName, "Ana");
  assert.equal(r.json.account.isAdmin, false);
  assert.equal(r.json.account.passkeys, 1);
  assert.match(r.json.account.avatarUrl, /^\/auth\/avatar\/a_.+\.svg$/);
  const setCookie = r.headers.getSetCookie().find((c) => c.startsWith("bp_session="))!;
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /Secure/);
  assert.match(setCookie, /SameSite=Strict/, "T-26d: no cross-site request carries the session");
  assert.match(setCookie, /Path=\//);
  const me = await b.req("GET", "/auth/me");
  assert.equal(me.json.account.id, r.json.account.id);
  assert.equal(typeof me.json.csrfToken, "string");
  assert.deepEqual(me.json.providers, [{ id: "passkey", label: "Passkey" }]);
});

test("sign in with the passkey on a fresh browser; the counter moves", async () => {
  const a = new Browser(t.base);
  const reg = await a.register("Ben");
  const fresh = new Browser(t.base);
  fresh.key = a.key;
  const r = await fresh.login();
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.account.id, reg.json.account.id);
  assert.equal(t.auth.store.passkeysOf(reg.json.account.id)[0]!.counter, 1);
  assert.ok(t.auth.store.passkeysOf(reg.json.account.id)[0]!.lastUsedAt);
});

test("add a device: a second passkey on the same account, both sign in", async () => {
  const b = new Browser(t.base);
  const reg = await b.register("Cy");
  const phone = new SoftKey(t.base);
  const o = await b.req("POST", "/auth/passkey/register/options", {});
  assert.equal(o.status, 200);
  assert.equal(o.json.addingDevice, true);
  assert.equal(o.json.options.excludeCredentials.length, 1, "the existing passkey is excluded");
  const v = await b.req("POST", "/auth/passkey/register/verify", { ceremonyId: o.json.ceremonyId, response: phone.register(o.json.options), deviceName: "Cy's phone" });
  assert.equal(v.status, 200, JSON.stringify(v.json));
  assert.equal(v.json.account.id, reg.json.account.id);
  assert.equal(v.json.account.passkeys, 2);
  const list = await b.req("GET", "/auth/passkeys");
  assert.deepEqual(list.json.passkeys.map((p: { deviceName: string }) => p.deviceName), ["This device", "Cy's phone"]);
  const other = new Browser(t.base);
  other.key = phone;
  const l = await other.login();
  assert.equal(l.json.account.id, reg.json.account.id);
});

test("adding a device needs the CSRF token", async () => {
  const b = new Browser(t.base);
  await b.register("Dee");
  b.csrf = "";
  const o = await b.req("POST", "/auth/passkey/register/options", {});
  assert.equal(o.status, 403);
});

test("a passkey ceremony is single use and bound to its origin", async () => {
  const b = new Browser(t.base);
  await b.register("Eve");
  const o = await b.req("POST", "/auth/passkey/login/options", {});
  const response = b.key.login(o.json.options, 0, { origin: "https://evil.example" });
  const bad = await b.req("POST", "/auth/passkey/login/verify", { ceremonyId: o.json.ceremonyId, response });
  assert.equal(bad.status, 401);
  // The same ceremony cannot be retried, even with a good answer.
  const again = await b.req("POST", "/auth/passkey/login/verify", { ceremonyId: o.json.ceremonyId, response: b.key.login(o.json.options) });
  assert.equal(again.status, 400);
  // An unknown passkey is refused.
  const o2 = await b.req("POST", "/auth/passkey/login/options", {});
  const stranger = new SoftKey(t.base);
  stranger.register({ challenge: "x", rp: {}, user: { id: "x" } });
  const r = await b.req("POST", "/auth/passkey/login/verify", { ceremonyId: o2.json.ceremonyId, response: stranger.login(o2.json.options) });
  assert.equal(r.status, 401);
});

test("a replayed (cloned) passkey counter is refused", async () => {
  const b = new Browser(t.base);
  await b.register("Fay");
  assert.equal((await b.login()).status, 200);
  assert.equal((await b.login()).status, 200);
  const o = await b.req("POST", "/auth/passkey/login/options", {});
  const r = await b.req("POST", "/auth/passkey/login/verify", { ceremonyId: o.json.ceremonyId, response: b.key.login(o.json.options, 0, { counter: 1 }) });
  assert.equal(r.status, 401);
});

test("log out ends the session on the server", async () => {
  const b = new Browser(t.base);
  await b.register("Gus");
  const token = b.cookies.get("bp_session")!;
  const r = await b.req("POST", "/auth/logout", {});
  assert.equal(r.status, 204);
  assert.equal(b.cookies.has("bp_session"), false);
  b.cookies.set("bp_session", token);
  assert.equal((await b.req("GET", "/auth/me")).json.account, null);
});

test("display name can change; generated avatar is an SVG", async () => {
  const b = new Browser(t.base);
  const reg = await b.register("Hal");
  const p = await b.req("PATCH", "/auth/me", { displayName: "  Hal 9000 " });
  assert.equal(p.status, 200);
  assert.equal(p.json.account.displayName, "Hal 9000");
  assert.equal((await b.req("PATCH", "/auth/me", { displayName: "" })).status, 400);
  const svg = await fetch(`${t.base}${reg.json.account.avatarUrl}`);
  assert.equal(svg.status, 200);
  assert.match(svg.headers.get("content-type")!, /image\/svg\+xml/);
  assert.match(await svg.text(), /^<svg /);
  assert.equal((await fetch(`${t.base}/auth/avatar/a_nobody.svg`)).status, 404);
});

test("every auth table round-trips through Drizzle (DDL matches the schema)", () => {
  const db = t.auth.store.db;
  const now = Date.now();
  db.insert(accounts).values({ id: "a_roundtrip", displayName: "R", avatar: "gen:1", createdAt: now, isAdmin: false }).run();
  db.insert(passkeys).values({ id: "pk", accountId: "a_roundtrip", publicKey: "k", counter: 0, transports: "[]", deviceName: "d", createdAt: now, lastUsedAt: null }).run();
  db.insert(sessions).values({ idHash: "h", accountId: "a_roundtrip", csrf: "c", createdAt: now, expiresAt: now + 1 }).run();
  db.insert(accountMembers).values({ partyId: "p", memberId: "m", accountId: "a_roundtrip", role: "member", linkedAt: now }).run();
  db.insert(oauthIdentities).values({ provider: "discord", providerUserId: "1", accountId: "a_roundtrip", createdAt: now }).run();
  assert.equal(db.select().from(accounts).all().some((a) => a.id === "a_roundtrip" && a.isAdmin === false), true);
  assert.equal(db.select().from(passkeys).all().some((p) => p.id === "pk"), true);
  assert.equal(db.select().from(sessions).all().some((s) => s.idHash === "h"), true);
  assert.equal(db.select().from(accountMembers).all().some((m) => m.partyId === "p"), true);
  assert.equal(db.select().from(oauthIdentities).all().some((i) => i.provider === "discord"), true);
});
