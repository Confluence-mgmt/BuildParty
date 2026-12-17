/**
 * T-31 routes with real T-27 accounts (software passkeys): reports, the
 * auto-hide threshold, rate limits, admin-only routes, levels.
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Browser, startApp, type TestApp } from "./helpers.ts";

let t: TestApp;
before(async () => {
  t = await startApp({ reportThreshold: 3, reportsPerHour: 3, reportsPerDay: 5 });
  for (const id of ["slime-race", "loud-game", "quiet-game", "spam-1", "spam-2", "spam-3", "spam-4", "spam-5", "spam-6"]) t.gallery.games.set(id, { title: id, ownerAccountIds: ["a_owner"] });
});
after(async () => t?.close());

test("three different people reporting a game hide it pending review; one person reporting twice counts once", async () => {
  const [ana, ben, cy] = [await t.user("Ana"), await t.user("Ben"), await t.user("Cy")];
  const r1 = await ana.req("POST", "/safety/reports", { gameId: "slime-race", reason: "hate", text: "slur on the win screen" });
  assert.equal(r1.status, 201);
  assert.equal(r1.json.hidden, false);
  const again = await ana.req("POST", "/safety/reports", { gameId: "slime-race", reason: "hate", text: "again" });
  assert.equal(again.status, 200);
  assert.equal(again.json.already, true);
  assert.equal((await ben.req("POST", "/safety/reports", { gameId: "slime-race", reason: "other", text: "" })).json.hidden, false);
  assert.equal(t.gallery.hidden.has("slime-race"), false);
  const r3 = await cy.req("POST", "/safety/reports", { gameId: "slime-race", reason: "hate", text: "yes really" });
  assert.equal(r3.json.hidden, true);
  assert.ok(t.gallery.hidden.has("slime-race"), "the gallery was told to hide it");
  assert.equal(t.safety.isListed("slime-race"), false);
  assert.deepEqual(t.safety.store.gameState("slime-race"), { state: "hidden", auto: true });
  const audit = t.safety.store.auditLog(10, "slime-race");
  assert.equal(audit[0]!.actor, "system");
  assert.equal(audit[0]!.action, "auto-hide");
});

test("reports need an account, a known game, a real reason, and are rate limited per account", async () => {
  const anon = new Browser(t.base);
  assert.equal((await anon.req("POST", "/safety/reports", { gameId: "loud-game", reason: "hate", text: "" })).status, 401);
  const dee = await t.user("Dee");
  assert.equal((await dee.req("POST", "/safety/reports", { gameId: "nope", reason: "hate", text: "" })).status, 404);
  assert.equal((await dee.req("POST", "/safety/reports", { gameId: "loud-game", reason: "because", text: "" })).status, 400);
  assert.equal((await dee.req("POST", "/safety/reports", { gameId: "loud-game", reason: "other", text: "x".repeat(501) })).status, 400);
  assert.equal((await dee.req("POST", "/safety/reports", { gameId: "loud-game", reason: "other", text: "", extra: 1 })).status, 400);
  // CSRF: without the token, refused.
  const noCsrf = await dee.req("POST", "/safety/reports", { gameId: "loud-game", reason: "other", text: "" }, { "x-csrf-token": "" });
  assert.equal(noCsrf.status, 403);
  const cross = await dee.req("POST", "/safety/reports", { gameId: "loud-game", reason: "other", text: "" }, { origin: "https://evil.example" });
  assert.equal(cross.status, 403);
  // 3 per hour, 5 per day.
  const codes: number[] = [];
  for (const g of ["spam-1", "spam-2", "spam-3", "spam-4"]) codes.push((await dee.req("POST", "/safety/reports", { gameId: g, reason: "other", text: "" })).status);
  assert.deepEqual(codes, [201, 201, 201, 429]);
  t.clock.t += 3600_001;
  codes.length = 0;
  for (const g of ["spam-4", "spam-5", "spam-6"]) codes.push((await dee.req("POST", "/safety/reports", { gameId: g, reason: "other", text: "" })).status);
  assert.deepEqual(codes, [201, 201, 429], "the daily cap holds after the hour");
});

test("T-29's report hook: same rules through the gallery's own route", async () => {
  const express = (await import("express")).default;
  const app = express();
  app.use(express.json());
  app.post("/api/gallery/:slug/report", (req, res) => t.safety.report(req, res, String(req.params.slug)));
  const server = await new Promise<import("node:http").Server>((r) => {
    const s = app.listen(0, "127.0.0.1", () => r(s));
  });
  try {
    const port = (server.address() as import("node:net").AddressInfo).port;
    // Same cookie, but the gallery lives on the same origin in production: send the auth origin.
    const eve = await t.user("Eve");
    const res = await fetch(`http://127.0.0.1:${port}/api/gallery/quiet-game/report`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: eve.cookieHeader(), origin: t.base, "x-csrf-token": eve.csrf },
      body: JSON.stringify({ reason: "copyright", text: "it's a copy" }),
    });
    assert.equal(res.status, 201);
    assert.equal(t.safety.store.reports("quiet-game", "open")[0]!.reason, "copyright");
  } finally {
    await new Promise((r) => server.close(r));
  }
});

const ADMIN_ROUTES: [string, string, unknown?][] = [
  ["GET", "/safety/admin/queue"],
  ["GET", "/safety/admin/audit"],
  ["GET", "/safety/admin/bans"],
  ["POST", "/safety/admin/games/loud-game/hide", {}],
  ["POST", "/safety/admin/games/loud-game/restore", {}],
  ["POST", "/safety/admin/games/loud-game/unpublish", {}],
  ["POST", "/safety/admin/accounts/a_owner/ban", {}],
  ["POST", "/safety/admin/accounts/a_owner/unban", {}],
];

test("every admin route: 401 signed out, 403 for a signed-in non-admin, and nothing changes", async () => {
  const before = t.safety.store.auditLog(1000).length;
  const anon = new Browser(t.base);
  const fay = await t.user("Fay");
  for (const [m, p, body] of ADMIN_ROUTES) {
    assert.equal((await anon.req(m, p, body)).status, 401, `${m} ${p} signed out`);
    assert.equal((await fay.req(m, p, body)).status, 403, `${m} ${p} non-admin`);
  }
  assert.equal(t.safety.store.auditLog(1000).length, before);
  assert.equal(t.safety.store.isBanned("a_owner"), false);
  assert.equal(t.gallery.unpublished.has("loud-game"), false);
});

test("an admin works the queue: every action reaches the gallery and writes one audit row", async () => {
  const mike = await t.user("Mike", true);
  const q = await mike.req("GET", "/safety/admin/queue");
  assert.equal(q.status, 200);
  const slime = q.json.games.find((g: { gameId: string }) => g.gameId === "slime-race");
  assert.equal(slime.state, "hidden");
  assert.equal(slime.autoHidden, true);
  assert.equal(slime.reporters, 3);
  assert.equal(slime.reasons.hate, 2);
  assert.deepEqual(slime.ownerAccountIds, ["a_owner"]);

  const count = () => t.safety.store.auditLog(1000).length;
  const steps: [string, unknown, (j: any) => void][] = [
    ["/safety/admin/games/slime-race/restore", { note: "false alarm" }, (j) => assert.equal(j.state, "visible")],
    ["/safety/admin/games/slime-race/hide", {}, (j) => assert.equal(j.state, "hidden")],
    ["/safety/admin/games/slime-race/unpublish", { note: "slur confirmed" }, (j) => assert.equal(j.state, "unpublished")],
    ["/safety/admin/accounts/a_owner/ban", { note: "repeat" }, (j) => assert.equal(j.banned, true)],
    ["/safety/admin/accounts/a_owner/unban", {}, (j) => assert.equal(j.banned, false)],
  ];
  for (const [path, body, check] of steps) {
    const n = count();
    const r = await mike.req("POST", path, body);
    assert.equal(r.status, 200, `${path}: ${JSON.stringify(r.json)}`);
    check(r.json);
    assert.equal(count(), n + 1, `${path} wrote one audit row`);
    const last = t.safety.store.auditLog(1)[0]!;
    assert.equal(last.actor, mike.id);
    assert.equal(last.action, path.split("/").pop());
  }
  assert.deepEqual(t.gallery.calls.slice(-3), ["show slime-race", "hide slime-race", "unpublish slime-race"]);
  // Actions resolved the open reports: the restored game left the queue.
  assert.equal(t.safety.store.reports("slime-race", "open").length, 0);
  const audit = await mike.req("GET", "/safety/admin/audit");
  assert.equal(audit.json.intact, true);
  assert.equal(audit.json.entries[0].action, "unban");
  // An admin can't ban themselves; unknown actions are 404; CSRF still applies to admins.
  assert.equal((await mike.req("POST", `/safety/admin/accounts/${mike.id}/ban`, {})).status, 400);
  assert.equal((await mike.req("POST", "/safety/admin/games/slime-race/delete", {})).status, 404);
  assert.equal((await mike.req("POST", "/safety/admin/games/slime-race/hide", {}, { "x-csrf-token": "nope" })).status, 403);
});

test("a banned account's publish check fails", async () => {
  const mike = await t.user("Mike2", true);
  await mike.req("POST", "/safety/admin/accounts/a_spammer/ban", { note: "spam" });
  const r = await t.safety.checks.run({ gameId: "g", version: "v1", title: "Fine", pitch: "Fine game", tags: [], contentLevel: "everyone", files: [], read: () => undefined, publisherId: "a_spammer" });
  assert.equal(r.pass, false);
  assert.equal(r.issues[0]!.category, "banned");
});

test("levels: party level by host token only; viewer level per account, everyone when signed out", async () => {
  t.parties.add("p1", 1, [["m_host", "Hana"], ["m_g", "Gil"]]);
  assert.equal((await fetch(`${t.base}/safety/levels/party/p1`).then((r) => r.json())).level, "everyone");
  const put = (token: string, level: string) =>
    fetch(`${t.base}/safety/levels/party/p1`, { method: "PUT", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ level }) });
  assert.equal((await put(t.parties.memberToken("p1", "m_g"), "mature")).status, 403);
  assert.equal((await put("", "mature")).status, 403);
  assert.equal((await put(t.parties.hostToken("p1"), "spicy")).status, 400);
  assert.equal((await put(t.parties.hostToken("p1"), "teen")).status, 200);
  assert.equal(t.safety.partyLevel("p1"), "teen");
  assert.equal(t.safety.store.gameLevel("some-game", "p1"), "teen", "a game takes its party's level until set");

  const anon = new Browser(t.base);
  assert.equal((await anon.req("GET", "/safety/me/level")).json.level, "everyone");
  // T-31b: a signed-out viewer may raise their own level for this browser session, only with a confirm.
  assert.equal((await anon.req("PUT", "/safety/me/level", { level: "mature" })).status, 400, "no confirm");
  assert.equal((await anon.req("GET", "/safety/me/level")).json.level, "everyone");
  const gus = await t.user("Gus");
  assert.equal((await gus.req("GET", "/safety/me/level")).json.level, "everyone");
  assert.equal((await gus.req("PUT", "/safety/me/level", { level: "teen" })).status, 200);
  assert.equal((await gus.req("GET", "/safety/me/level")).json.level, "teen");
});

test("policy route: the markdown shown at publish time, categories, levels and reasons", async () => {
  const p = await fetch(`${t.base}/safety/policy`).then((r) => r.json());
  assert.match(p.markdown, /# What can go in a published game/);
  assert.equal(p.categories.length, 7);
  assert.deepEqual(p.levels.map((l: { id: string }) => l.id), ["everyone", "teen", "mature"]);
  assert.ok(p.reasons.some((r: { id: string }) => r.id === "copyright"));
});

test("review fix: after an admin restores a game, the same reporters can't hide it again (their reports still reach the queue)", async () => {
  t.gallery.games.set("comeback", { title: "Comeback", ownerAccountIds: [] });
  const admin = await t.user("Ivy", true);
  const crew = [await t.user("R1"), await t.user("R2"), await t.user("R3")];
  for (const b of crew) await b.req("POST", "/safety/reports", { gameId: "comeback", reason: "other", text: "" });
  assert.equal(t.safety.store.gameState("comeback").state, "hidden");
  const rs = await admin.req("POST", "/safety/admin/games/comeback/restore", {});
  assert.equal(rs.status, 200, JSON.stringify(rs.json));
  for (const b of crew) assert.equal((await b.req("POST", "/safety/reports", { gameId: "comeback", reason: "other", text: "again" })).json.hidden, false);
  assert.equal(t.safety.store.gameState("comeback").state, "visible");
  assert.equal(t.safety.store.reports("comeback", "open").length, 3, "still in the queue for the admin");
  // Three new people still can.
  const fresh = [await t.user("N1"), await t.user("N2"), await t.user("N3")];
  const last = [];
  for (const b of fresh) last.push((await b.req("POST", "/safety/reports", { gameId: "comeback", reason: "hate", text: "" })).json.hidden);
  assert.deepEqual(last, [false, false, true]);
});

test("review fix: reports that reach the threshold together hide the game once, with one audit row", async () => {
  t.gallery.games.set("rush", { title: "Rush", ownerAccountIds: [] });
  const people = await Promise.all(["Q1", "Q2", "Q3", "Q4", "Q5"].map((n) => t.user(n)));
  const before = t.gallery.calls.filter((c) => c === "hide rush").length;
  await Promise.all(people.map((b) => b.req("POST", "/safety/reports", { gameId: "rush", reason: "other", text: "" })));
  assert.equal(t.gallery.calls.filter((c) => c === "hide rush").length - before, 1);
  assert.equal(t.safety.store.auditLog(1000, "rush").filter((e) => e.action === "auto-hide").length, 1);
});

test("review fix: without the gallery's game list, reports are refused (no made-up ids in the queue)", async () => {
  const bare = await startApp({ describe: undefined });
  try {
    const b = await bare.user("Zed");
    assert.equal((await b.req("POST", "/safety/reports", { gameId: "made-up", reason: "other", text: "" })).status, 503);
    assert.equal(bare.safety.store.queueGameIds().length, 0);
  } finally {
    await bare.close();
  }
});
