/** T-27 security checks: session fixation, CSRF, a claim race, isAdmin escalation. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Browser, startApp, type TestApp } from "./helpers.ts";
import { newAccountId } from "../src/store.ts";

let t: TestApp;
before(async () => {
  t = await startApp();
  t.parties.add("p_race", 1000, [["m_host", "Hana"], ["m_guest", "Gil"]]);
  t.parties.add("p_csrf", 1000, [["m_host", "Hana"], ["m_guest", "Gil"]]);
});
after(async () => t.close());

// ------------------------------------------------------------ session fixation

test("session fixation: a cookie planted before sign-in never becomes a session", async () => {
  const victim = new Browser(t.base);
  await victim.register("Victim");
  await victim.req("POST", "/auth/logout", {});
  const planted = "attacker-chosen-session-id-0123456789abcdef";
  victim.cookies.set("bp_session", planted);
  const r = await victim.login();
  assert.equal(r.status, 200);
  const issued = victim.cookies.get("bp_session")!;
  assert.notEqual(issued, planted, "sign-in issues a fresh id");
  const attacker = new Browser(t.base);
  attacker.cookies.set("bp_session", planted);
  assert.equal((await attacker.req("GET", "/auth/me")).json.account, null, "the planted id is not signed in");
});

test("session fixation: signing in again replaces the old session id", async () => {
  const b = new Browser(t.base);
  await b.register("Rotator");
  const first = b.cookies.get("bp_session")!;
  await b.login();
  const second = b.cookies.get("bp_session")!;
  assert.notEqual(first, second);
  const old = new Browser(t.base);
  old.cookies.set("bp_session", first);
  assert.equal((await old.req("GET", "/auth/me")).json.account, null, "the pre-login id is dead");
  assert.ok((await b.req("GET", "/auth/me")).json.account);
});

test("register with a planted cookie also gets a fresh session", async () => {
  const b = new Browser(t.base);
  b.cookies.set("bp_session", "planted-value-planted-value-planted");
  const r = await b.register("Fresh");
  assert.equal(r.status, 201);
  assert.notEqual(b.cookies.get("bp_session"), "planted-value-planted-value-planted");
});

// ------------------------------------------------------------------- CSRF

test("CSRF: signed-in actions need the session's token, a JSON body and our origin", async () => {
  const b = new Browser(t.base);
  const reg = await b.register("Target");
  const seat = { partyId: "p_csrf", memberToken: t.parties.memberToken("p_csrf", "m_guest") };
  const good = b.csrf;
  const attempts: [string, () => Promise<{ status: number }>][] = [
    ["no token", () => b.req("POST", "/auth/claim", { seats: [seat] }, { "x-csrf-token": "" })],
    ["wrong token", () => b.req("POST", "/auth/claim", { seats: [seat] }, { "x-csrf-token": "x".repeat(good.length) })],
    ["foreign origin", () => b.req("POST", "/auth/claim", { seats: [seat] }, { origin: "https://evil.example" })],
    ["no origin", () => b.req("POST", "/auth/claim", { seats: [seat] }, { origin: "" })],
    ["cross-site fetch", () => b.req("POST", "/auth/claim", { seats: [seat] }, { "sec-fetch-site": "cross-site" })],
    ["form post", () => b.req("POST", "/auth/claim", { seats: [seat] }, { "content-type": "application/x-www-form-urlencoded" })],
    ["text/plain", () => b.req("POST", "/auth/claim", { seats: [seat] }, { "content-type": "text/plain" })],
    ["logout without token", () => b.req("POST", "/auth/logout", {}, { "x-csrf-token": "" })],
    ["rename without token", () => b.req("PATCH", "/auth/me", { displayName: "Pwned" }, { "x-csrf-token": "" })],
    ["continue without token", () => b.req("POST", "/auth/me/games/p_csrf/continue", {}, { "x-csrf-token": "" })],
  ];
  for (const [what, go] of attempts) {
    const r = await go();
    assert.ok(r.status === 403 || r.status === 415, `${what}: expected 403/415, got ${r.status}`);
  }
  assert.equal(t.auth.store.ownerOf("p_csrf", "m_guest"), undefined, "nothing was claimed");
  assert.equal(t.auth.store.account(reg.json.account.id)!.displayName, "Target");
  assert.ok((await b.req("GET", "/auth/me")).json.account, "still signed in");
  // The real client's request works.
  const ok = await b.req("POST", "/auth/claim", { seats: [seat] });
  assert.equal(ok.status, 200);
});

test("CSRF: sign-in routes refuse other origins too (no login CSRF)", async () => {
  const b = new Browser(t.base, "https://evil.example");
  assert.equal((await b.req("POST", "/auth/passkey/login/options", {})).status, 403);
  assert.equal((await b.req("POST", "/auth/passkey/register/options", { displayName: "x" })).status, 403);
});

// -------------------------------------------------------------- claim race

test("claim race: two accounts claim the same guest at once, exactly one wins", async () => {
  for (let round = 0; round < 10; round++) {
    const partyId = `p_race_${round}`;
    t.parties.add(partyId, 1000, [["m_host", "Hana"], ["m_guest", "Gil"]]);
    const seat = { partyId, memberToken: t.parties.memberToken(partyId, "m_guest") };
    const a = new Browser(t.base);
    const b = new Browser(t.base);
    await a.register("A");
    await b.register("B");
    const [ra, rb] = await Promise.all([a.req("POST", "/auth/claim", { seats: [seat] }), b.req("POST", "/auth/claim", { seats: [seat] })]);
    const statuses = [ra.status, rb.status].sort();
    assert.deepEqual(statuses, [200, 409], `round ${round}: ${ra.status}/${rb.status}`);
    const winner = ra.status === 200 ? a : b;
    const winnerId = (await winner.req("GET", "/auth/me")).json.account.id;
    assert.equal(t.auth.store.ownerOf(partyId, "m_guest"), winnerId);
  }
});

test("claim race: two tabs doing Save my stuff at once (register + claim) end with one owner", async () => {
  const seat = { partyId: "p_race", memberToken: t.parties.memberToken("p_race", "m_guest") };
  const a = new Browser(t.base);
  const b = new Browser(t.base);
  const [ra, rb] = await Promise.all([a.register("Tab1", [seat]), b.register("Tab2", [seat])]);
  assert.equal(ra.status, 201);
  assert.equal(rb.status, 201);
  const linked = [ra.json.claimed.linked.length, rb.json.claimed.linked.length].sort();
  assert.deepEqual(linked, [0, 1]);
  const loser = ra.json.claimed.linked.length ? rb : ra;
  assert.deepEqual(loser.json.claimed.refused, [{ partyId: "p_race", reason: "claimed-by-another-account" }]);
});

test("claiming again with the same account is harmless; a wrong token links nothing", async () => {
  t.parties.add("p_again", 1000, [["m_host", "Hana"], ["m_guest", "Gil"]]);
  const b = new Browser(t.base);
  await b.register("Again");
  const seat = { partyId: "p_again", memberToken: t.parties.memberToken("p_again", "m_guest") };
  assert.equal((await b.req("POST", "/auth/claim", { seats: [seat] })).json.linked.length, 1);
  const again = await b.req("POST", "/auth/claim", { seats: [seat] });
  assert.equal(again.status, 200);
  assert.equal(again.json.already.length, 1);
  const bad = await b.req("POST", "/auth/claim", { seats: [{ partyId: "p_again", memberToken: "not-a-real-member-token" }] });
  assert.equal(bad.status, 400);
  assert.deepEqual(bad.json.refused, [{ partyId: "p_again", reason: "bad-token" }]);
  // A member token of one party does not work for another.
  const cross = await b.req("POST", "/auth/claim", { seats: [{ partyId: "p_race", memberToken: t.parties.memberToken("p_again", "m_host") }] });
  assert.equal(cross.status, 400);
});

// --------------------------------------------------------- isAdmin escalation

test("isAdmin escalation: no request can set it", async () => {
  const b = new Browser(t.base);
  // Extra fields are refused, not ignored.
  assert.equal((await b.req("POST", "/auth/passkey/register/options", { displayName: "Mallory", isAdmin: true })).status, 400);
  assert.equal((await b.req("POST", "/auth/passkey/register/options", { displayName: "Mallory", id: "a_admin" })).status, 400);
  const reg = await b.register("Mallory");
  assert.equal(reg.json.account.isAdmin, false);
  assert.equal((await b.req("PATCH", "/auth/me", { displayName: "Mallory", isAdmin: true })).status, 400);
  assert.equal((await b.req("PATCH", "/auth/me", { isAdmin: true })).status, 400);
  // Smuggling it into the verify step does nothing either.
  const o = await b.req("POST", "/auth/passkey/register/options", {});
  const v = await b.req("POST", "/auth/passkey/register/verify", { ceremonyId: o.json.ceremonyId, response: b.key.register(o.json.options), isAdmin: true });
  assert.equal(v.status, 400);
  assert.equal((await b.req("GET", "/auth/admin/summary")).status, 403);
  assert.equal((await b.req("GET", "/auth/me")).json.account.isAdmin, false);
  assert.equal(t.auth.store.account(reg.json.account.id)!.isAdmin, false);
});

test("isAdmin comes only from config (ADMIN_ACCOUNT_IDS) and follows it", async () => {
  const adminId = newAccountId();
  const app = await startApp({ adminIds: [adminId] });
  try {
    // The configured id is never handed to a new passkey account (ids are random), so a stranger stays out.
    const b = new Browser(app.base);
    const reg = await b.register("Stranger");
    assert.notEqual(reg.json.account.id, adminId);
    assert.equal(reg.json.account.isAdmin, false);
    // The real admin account (created out of band here) is an admin.
    app.auth.store.createAccount({ id: adminId, displayName: "Mike", avatar: "gen:1", isAdmin: false });
    app.auth.store.syncAdmins([adminId]);
    assert.equal(app.auth.store.account(adminId)!.isAdmin, true);
    // Removing the id from config removes the flag at the next sync (server start).
    app.auth.store.syncAdmins([]);
    assert.equal(app.auth.store.account(adminId)!.isAdmin, false);
    // A stored flag that is not in config is cleared at sync.
    app.sqlite.prepare("UPDATE accounts SET is_admin = 1 WHERE id = ?").run(reg.json.account.id);
    app.auth.store.syncAdmins([adminId]);
    assert.equal(app.auth.store.account(reg.json.account.id)!.isAdmin, false);
  } finally {
    await app.close();
  }
});

test("the admin route works for a configured admin who signs in with a passkey", async () => {
  // Sign up first, then the operator puts that id in ADMIN_ACCOUNT_IDS and restarts.
  const first = await startApp();
  const b = new Browser(first.base);
  const reg = await b.register("Mike");
  const id = reg.json.account.id as string;
  first.auth.store.syncAdmins([id]);
  const s = await b.req("GET", "/auth/admin/summary");
  assert.equal(s.status, 200);
  assert.equal(typeof s.json.accounts, "number");
  await first.close();
});

test("passkey ceremonies are rate limited per client (no flooding the pending map)", async () => {
  const app = await startApp({ ceremoniesPerMinute: 3 });
  try {
    const b = new Browser(app.base);
    const codes: number[] = [];
    for (let i = 0; i < 5; i++) codes.push((await b.req("POST", "/auth/passkey/login/options", {})).status);
    assert.deepEqual(codes, [200, 200, 200, 429, 429]);
    assert.equal((await b.req("POST", "/auth/passkey/register/options", { displayName: "x" })).status, 429);
  } finally {
    await app.close();
  }
});
