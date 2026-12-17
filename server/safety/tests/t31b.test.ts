/**
 * T-31b safety fixes: auto-hide whatever the game's state, reporters told the
 * real state, one person with many accounts counts once (device and network),
 * new accounts that never played don't count, reports rate-limited per device,
 * the audit log's head anchored (tampering shows), guests' content level
 * toggle needs a confirm.
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { createSafety, FakeSafetyClassifier, networkOf, SafetyStore, type ReporterInfo } from "../src/index.ts";
import { auditHash } from "../src/store.ts";
import { Browser, FakeGallery, startApp, type TestApp } from "./helpers.ts";

const noAuth = { accountFor: () => undefined, requireAccount: () => undefined };

test("auto-hide runs whatever the game's state: an admin-unpublished game a host brought back is still hidden at the threshold", async () => {
  const t = await startApp({ reportThreshold: 3 });
  try {
    t.gallery.games.set("comeback", { title: "Comeback", ownerAccountIds: [] });
    const mike = await t.user("Mike", true);
    assert.equal((await mike.req("POST", "/safety/admin/games/comeback/unpublish", {})).status, 200);
    assert.equal(t.safety.store.gameState("comeback").state, "unpublished");
    // On main the host could publish again here; the game was public while safety still said "unpublished".
    t.gallery.unpublished.delete("comeback");
    t.gallery.calls.length = 0;
    for (const name of ["Ann", "Bo", "Cid"]) {
      const u = await t.user(name);
      const r = await u.req("POST", "/safety/reports", { gameId: "comeback", reason: "hate", text: "" });
      assert.equal(r.status, 201);
    }
    assert.deepEqual(t.gallery.calls, ["hide comeback"], "auto-hide reached the gallery");
    assert.equal(t.safety.store.gameState("comeback").state, "hidden");
  } finally {
    await t.close();
  }
});

test("a reporter's response is the gallery's real state, not moderation's last word", async () => {
  const t = await startApp({ reportThreshold: 3 });
  try {
    let hidden = false;
    t.gallery.games.set("liar", { title: "Liar", ownerAccountIds: [] });
    // describe() reports the gallery's state; the store says "unpublished" from an earlier takedown.
    const safety = t.safety;
    safety.store.setGameState("liar", "unpublished");
    t.gallery.setHidden = (id, h) => {
      t.gallery.calls.push(`${h ? "hide" : "show"} ${id}`);
      hidden = h;
    };
    Object.defineProperty(t.gallery.games, "get", { value: (id: string) => (id === "liar" ? { title: "Liar", ownerAccountIds: [], hidden } : undefined) });
    const answers: boolean[] = [];
    for (const name of ["Ann", "Bo", "Cid", "Dee"]) {
      const u = await t.user(name);
      const r = await u.req("POST", "/safety/reports", { gameId: "liar", reason: "hate", text: "" });
      answers.push(r.json.hidden);
      assert.equal(r.json.hidden, hidden, `${name} is told what the gallery shows`);
    }
    assert.deepEqual(answers, [false, false, true, true]);
  } finally {
    await t.close();
  }
});

test("three fresh accounts from one device don't trigger auto-hide; their reports still reach the queue", async () => {
  const accounts = new Map<string, ReporterInfo>();
  const t = await startApp({ reportThreshold: 3, reporterMinAgeHours: 24, reporter: (id) => accounts.get(id) });
  try {
    t.gallery.games.set("target", { title: "Target", ownerAccountIds: [] });
    // One person, one browser, three passkey accounts: the device cookie carries over.
    const device = new Browser(t.base);
    for (const name of ["Sock1", "Sock2", "Sock3"]) {
      device.cookies.delete("bp_session");
      const r = await device.register(name);
      assert.equal(r.status, 201);
      accounts.set(r.json.account.id, { createdAt: t.clock.t, playedWith: [] });
      const rep = await device.req("POST", "/safety/reports", { gameId: "target", reason: "hate", text: "" }, { "x-test-ip": "203.0.113.9" });
      assert.equal(rep.status, 201);
      assert.equal(rep.json.hidden, false);
    }
    assert.deepEqual(t.gallery.calls, []);
    assert.equal(t.safety.store.reports("target", "open").length, 3, "the admin still sees every report");
    assert.equal(t.safety.store.autoHideReporters("target"), 0, "fresh accounts that never played don't count");

    // Old accounts from that one device still count once (device), and from one network once.
    for (const id of accounts.keys()) accounts.set(id, { createdAt: t.clock.t - 48 * 3600_000, playedWith: [] });
    const sqlite = t.sqlite;
    sqlite.prepare("UPDATE safety_reports SET counts = 1").run();
    assert.equal(t.safety.store.autoHideReporters("target"), 1, "one device");
    sqlite.prepare("UPDATE safety_reports SET device = 'd' || id").run();
    assert.equal(t.safety.store.autoHideReporters("target"), 1, "one network");
    sqlite.prepare("UPDATE safety_reports SET network = 'n' || id").run();
    assert.equal(t.safety.store.autoHideReporters("target"), 3, "three devices on three networks are three people");
  } finally {
    await t.close();
  }
});

test("reporters that count: older than the minimum age, or played in an older account's party; a party you made yourself doesn't vouch", async () => {
  const accounts = new Map<string, ReporterInfo>();
  const t = await startApp({ reportThreshold: 3, reporterMinAgeHours: 24, reporter: (id) => accounts.get(id) });
  try {
    t.gallery.games.set("bad", { title: "Bad", ownerAccountIds: [] });
    const fresh = t.clock.t;
    const aged = t.clock.t - 30 * 3600_000;
    accounts.set("h_old", { createdAt: aged, playedWith: [] });
    accounts.set("h_new", { createdAt: fresh, playedWith: [] });
    const report = async (name: string, info: (id: string) => ReporterInfo, net: number) => {
      const u = await t.user(name);
      accounts.set(u.id, info(u.id));
      const r = await u.req("POST", "/safety/reports", { gameId: "bad", reason: "hate", text: "" }, { "x-test-ip": `198.51.${100 + net}.4` });
      assert.equal(r.status, 201);
    };
    // Fresh accounts that only played in their own party, or in another fresh account's party: don't count.
    await report("SelfParty", (id) => ({ createdAt: fresh, playedWith: [id] }), 0);
    await report("FreshHost", () => ({ createdAt: fresh, playedWith: ["h_new"] }), 1);
    assert.equal(t.safety.store.autoHideReporters("bad"), 0);
    await report("Old", () => ({ createdAt: t.clock.t - 25 * 3600_000, playedWith: [] }), 2);
    await report("Guest", () => ({ createdAt: fresh, playedWith: ["h_old"] }), 3);
    assert.deepEqual(t.gallery.calls, []);
    await report("Older", () => ({ createdAt: aged, playedWith: [] }), 4);
    assert.deepEqual(t.gallery.calls, ["hide bad"]);
  } finally {
    await t.close();
  }
});

test("reports are rate-limited per network too: dropping cookies doesn't reset the limit", async () => {
  const t = await startApp({ reportsPerNetworkHour: 2, reportsPerHour: 100 });
  try {
    for (const id of ["n1", "n2", "n3"]) t.gallery.games.set(id, { title: id, ownerAccountIds: [] });
    const codes: number[] = [];
    for (const [i, g] of ["n1", "n2", "n3"].entries()) {
      const fresh = await t.user(`NoCookie${i}`);
      codes.push((await fresh.req("POST", "/safety/reports", { gameId: g, reason: "other", text: "" }, { "x-test-ip": "192.0.2.50" })).status);
    }
    assert.deepEqual(codes, [201, 201, 429]);
  } finally {
    await t.close();
  }
});

test("the direct report route answers 404 for a game the reporter can't see (no probing private games)", async () => {
  const t = await startApp({ canSee: (_req, id) => id !== "secret" });
  try {
    t.gallery.games.set("secret", { title: "Secret", ownerAccountIds: [] });
    t.gallery.games.set("open", { title: "Open", ownerAccountIds: [] });
    const u = await t.user("Prober");
    assert.equal((await u.req("POST", "/safety/reports", { gameId: "secret", reason: "other", text: "" })).status, 404);
    assert.equal((await u.req("POST", "/safety/reports", { gameId: "open", reason: "other", text: "" })).status, 201);
    assert.equal(t.safety.store.reports("secret").length, 0);
  } finally {
    await t.close();
  }
});

test("reports are rate-limited per device, across accounts", async () => {
  const t = await startApp({ reportsPerDeviceHour: 2, reportsPerHour: 100 });
  try {
    for (const id of ["g1", "g2", "g3"]) t.gallery.games.set(id, { title: id, ownerAccountIds: [] });
    const device = new Browser(t.base);
    const codes: number[] = [];
    for (const [i, g] of ["g1", "g2", "g3"].entries()) {
      device.cookies.delete("bp_session");
      await device.register(`Acc${i}`);
      codes.push((await device.req("POST", "/safety/reports", { gameId: g, reason: "other", text: "" })).status);
    }
    assert.deepEqual(codes, [201, 201, 429]);
    // Another browser is not limited by that one.
    const other = await t.user("Other");
    assert.equal((await other.req("POST", "/safety/reports", { gameId: "g3", reason: "other", text: "" })).status, 201);
  } finally {
    await t.close();
  }
});

test("networks: IPv4 /24 and IPv6 /48", () => {
  assert.equal(networkOf("203.0.113.9"), "203.0.113.0/24");
  assert.equal(networkOf("::ffff:203.0.113.200"), "203.0.113.0/24");
  assert.equal(networkOf("2001:db8:abcd:12::1"), "2001:db8:abcd::/48");
  assert.equal(networkOf("2001:db8::1"), "2001:db8:0::/48");
});

test("the audit head is anchored: rewriting the chain or cutting rows off the end is detected", () => {
  const sqlite = new Database(":memory:");
  const logs: string[] = [];
  const s = new SafetyStore(sqlite, () => 1000, (l) => logs.push(l));
  for (const a of ["hide", "restore", "unpublish"]) s.audit({ actor: "a_mike", action: a, targetKind: "game", targetId: "g1" });
  assert.equal(s.verifyAudit(), true);
  assert.equal(logs.length, 3);
  assert.match(logs[2]!, /^audit head 3 [0-9a-f]{64}$/, "each new head goes to the server log");
  assert.deepEqual(s.auditHead(), { seq: 3, hash: s.auditLog(1)[0]!.hash });

  // Tamper with one row and recompute every hash after it: the chain is whole again, but the head isn't.
  sqlite.exec("DROP TRIGGER safety_audit_no_update; DROP TRIGGER safety_audit_no_delete");
  sqlite.prepare("UPDATE safety_audit SET note = 'nothing to see' WHERE seq = 2").run();
  let prev = "0".repeat(64);
  for (const e of s.auditLog(100).reverse()) {
    const hash = auditHash(prev, e);
    sqlite.prepare("UPDATE safety_audit SET prev_hash = ?, hash = ? WHERE seq = ?").run(prev, hash, e.seq);
    prev = hash;
  }
  const st = s.auditStatus();
  assert.equal(st.chain, true);
  assert.equal(st.anchored, false);
  assert.equal(s.verifyAudit(), false);

  // Cutting the last row off is caught too.
  const t2 = new Database(":memory:");
  const s2 = new SafetyStore(t2);
  s2.audit({ actor: "a", action: "hide", targetKind: "game", targetId: "g" });
  s2.audit({ actor: "a", action: "unpublish", targetKind: "game", targetId: "g" });
  t2.exec("DROP TRIGGER safety_audit_no_delete");
  t2.prepare("DELETE FROM safety_audit WHERE seq = 2").run();
  assert.equal(s2.verifyAudit(), false);

  // The head itself only moves forward and can't be deleted.
  const t3 = new Database(":memory:");
  const s3 = new SafetyStore(t3);
  s3.audit({ actor: "a", action: "hide", targetKind: "game", targetId: "g" });
  s3.audit({ actor: "a", action: "restore", targetKind: "game", targetId: "g" });
  assert.throws(() => t3.prepare("UPDATE safety_audit_head SET seq = 1").run(), /only moves forward/);
  assert.throws(() => t3.prepare("DELETE FROM safety_audit_head").run(), /append-only/);
  // REPLACE deletes without firing DELETE triggers: refused by the insert triggers instead.
  assert.throws(() => t3.prepare("INSERT OR REPLACE INTO safety_audit_head (id, seq, hash, at) VALUES (1, 1, 'forged', 0)").run(), /only moves forward/);
  assert.throws(() => t3.prepare("INSERT OR REPLACE INTO safety_audit (seq, at, actor, action, target_kind, target_id, note, prev_hash, hash) VALUES (2, 0, 'x', 'x', 'game', 'g', '', 'p', 'h')").run(), /append-only/);
  assert.equal(s3.verifyAudit(), true);
  s3.audit({ actor: "a", action: "hide", targetKind: "game", targetId: "g" });
  assert.equal(s3.auditHead()!.seq, 3, "the head still moves forward");
});

test("boot: a broken audit log is logged; a log from before the anchor gets its head once", () => {
  const sqlite = new Database(":memory:");
  const s = new SafetyStore(sqlite);
  s.audit({ actor: "a", action: "hide", targetKind: "game", targetId: "g" });
  // A database from T-31: rows but no head.
  sqlite.exec("DROP TRIGGER safety_audit_head_no_delete; DELETE FROM safety_audit_head");
  const logs: string[] = [];
  createSafety({ sqlite, auth: noAuth, classifier: new FakeSafetyClassifier(), gallery: new FakeGallery(), log: (l) => logs.push(l) });
  assert.ok(logs.some((l) => /anchored an existing log/.test(l)), logs.join("\n"));
  assert.ok(logs.some((l) => /^audit head at boot 1 [0-9a-f]{64}$/.test(l)), "the head is logged at every boot, to compare with the last run");
  assert.equal(new SafetyStore(sqlite).verifyAudit(), true);
  // Now break it and boot again.
  sqlite.exec("DROP TRIGGER safety_audit_no_update");
  sqlite.prepare("UPDATE safety_audit SET note = 'x'").run();
  const again: string[] = [];
  createSafety({ sqlite, auth: noAuth, classifier: new FakeSafetyClassifier(), gallery: new FakeGallery(), log: (l) => again.push(l) });
  assert.ok(again.some((l) => /AUDIT LOG BROKEN at boot/.test(l)), again.join("\n"));
});

let t: TestApp;
before(async () => {
  t = await startApp();
});
after(async () => t?.close());

test("admin check endpoint: the chain and its head, admins only", async () => {
  const anon = new Browser(t.base);
  assert.equal((await anon.req("GET", "/safety/admin/audit/verify")).status, 401);
  const mike = await t.user("Mike", true);
  await mike.req("POST", "/safety/admin/games/g9/hide", {});
  const v = (await mike.req("GET", "/safety/admin/audit/verify")).json;
  assert.equal(v.intact, true);
  assert.equal(v.rows, 1);
  assert.equal(v.head.seq, 1);
});

test("guest content level: everyone by default; a confirmed toggle for this session; cross-site is refused", async () => {
  const g = new Browser(t.base);
  assert.equal((await g.req("GET", "/safety/me/level")).json.level, "everyone");
  assert.equal((await g.req("PUT", "/safety/me/level", { level: "teen" })).status, 400, "needs a confirm");
  assert.equal((await g.req("PUT", "/safety/me/level", { level: "mature", confirm: true }, { origin: "https://evil.example" })).status, 403);
  assert.equal((await g.req("PUT", "/safety/me/level", { level: "mature", confirm: true }, { "sec-fetch-site": "cross-site" })).status, 403);
  assert.equal((await g.req("GET", "/safety/me/level")).json.level, "everyone");
  const ok = await g.req("PUT", "/safety/me/level", { level: "teen", confirm: true });
  assert.equal(ok.status, 200);
  assert.match(ok.headers.get("set-cookie") ?? "", /bp_level=teen; Path=\/; HttpOnly; SameSite=Strict$/, "a session cookie");
  assert.equal((await g.req("GET", "/safety/me/level")).json.level, "teen");
  // A forged cookie value is everyone.
  g.cookies.set("bp_level", "extreme");
  assert.equal((await g.req("GET", "/safety/me/level")).json.level, "everyone");
});
