// T-26b / T-26c: a party's game server runs party-written code, so what it
// holds must never let it make a ticket. T-26b gave each world a per-party
// HMAC key (it could still mint its own party's seats); T-26c signs world
// tickets with the server's RSA key and gives worlds the public key only.
// Spot-check of PRs 67/68, finding 4: a world ticket claiming a longer life
// than the server gives is refused, and a changed member breaks the signature.
import assert from "node:assert/strict";
import { createHmac, createPrivateKey, randomBytes, sign, verify } from "node:crypto";
import { test } from "node:test";
import Database from "better-sqlite3";
import { newWorldSigningKey, Tickets, WORLD_TICKET_SKEW_SECONDS, WORLD_TICKET_TTL_SECONDS, worldSigningKey } from "../src/ticket.ts";

const key = randomBytes(32);
const pem = newWorldSigningKey();
let nowMs = Date.now();
const t = new Tickets(key, () => nowMs, pem);
const b64 = (b: Buffer | string) => Buffer.from(b).toString("base64url");
const mac = (k: Buffer, data: string) => b64(createHmac("sha256", k).update("ticket").update("\0").update(data).digest());
const sec = () => Math.floor(nowMs / 1000);
/** A ticket made by hand with an HMAC key: what a game server holding `k` could mint. */
function mint(k: Buffer, body: Record<string, unknown>): string {
  const payload = b64(JSON.stringify(body));
  return `bpt1.${payload}.${mac(k, payload)}`;
}
/** Signed with the server's own private key (what only the party server can do). */
function serverSigned(body: Record<string, unknown>): string {
  const payload = b64(JSON.stringify(body));
  return `bpt1.${payload}.${b64(sign("sha256", Buffer.from(`ticket\0${payload}`), createPrivateKey(pem)))}`;
}

test("worlds get a public key that verifies world tickets and signs nothing", () => {
  const pub = t.worldVerifyKey();
  assert.match(pub, /^-----BEGIN PUBLIC KEY-----\n/);
  assert.ok(!pub.includes("PRIVATE"));
  assert.equal(pub, new Tickets(randomBytes(32), Date.now, pem).worldVerifyKey(), "the same for every party and any ticket key");
  const { ticket } = t.issue("p_a", "m1", 60, "src", "world");
  const [, payload, sig] = ticket.split(".");
  assert.ok(verify("sha256", Buffer.from(`ticket\0${payload}`), pub, Buffer.from(sig!, "base64url")), "what the world checks with the public key");
  const r = t.verify(ticket, "p_a");
  assert.ok(r.ok && r.ticket.memberId === "m1" && r.ticket.use === "world");
});

test("no HMAC key mints a world ticket: not the ticket key, not a T-26b world key", () => {
  const worldA = createHmac("sha256", key).update("bp-world-key-v1").update("\0").update("p_a").digest();
  for (const k of [key, worldA, randomBytes(32)]) {
    assert.deepEqual(t.verify(mint(k, { p: "p_a", m: "m1", e: sec() + 60, s: "", u: "world" }), "p_a"), { ok: false, reason: "bad-signature" });
  }
});

test("a forged member: the payload changed, the signature kept", () => {
  const good = t.issue("p_a", "m1", 60, "src", "world").ticket;
  const [, payload, sig] = good.split(".");
  const body = JSON.parse(Buffer.from(payload!, "base64url").toString("utf8")) as Record<string, unknown>;
  const forged = `bpt1.${b64(JSON.stringify({ ...body, m: "m2" }))}.${sig}`;
  assert.deepEqual(t.verify(forged, "p_a"), { ok: false, reason: "bad-signature" });
});

test("world tickets live at most two minutes; an expired or longer one is refused", () => {
  const long = t.issue("p_a", "m1", 12 * 3600, "src", "world");
  assert.equal(long.expiresAt, sec() + WORLD_TICKET_TTL_SECONDS, "issue cuts a world ticket to its life");
  assert.ok(t.verify(long.ticket, "p_a").ok);
  const limit = WORLD_TICKET_TTL_SECONDS + WORLD_TICKET_SKEW_SECONDS;
  assert.ok(t.verify(serverSigned({ p: "p_a", m: "m1", e: sec() + limit, s: "", u: "world" }), "p_a").ok, "clock slack");
  assert.deepEqual(t.verify(serverSigned({ p: "p_a", m: "m1", e: sec() + limit + 1, s: "", u: "world" }), "p_a"), { ok: false, reason: "too-long" });
  assert.deepEqual(t.verify(serverSigned({ p: "p_a", m: "m1", e: sec() + 86_400 * 365, s: "", u: "world" }), "p_a"), { ok: false, reason: "too-long" });
  const soon = t.issue("p_a", "m1", 60, "src", "world").ticket;
  nowMs += 61_000;
  try {
    assert.deepEqual(t.verify(soon, "p_a"), { ok: false, reason: "expired" });
    assert.ok(t.verify(soon, "p_a", { ignoreExpiry: true }).ok, "T-24e: the revoke recheck of a seat already in");
  } finally {
    nowMs -= 61_000;
  }
});

test("build tickets keep the ticket key and their long life; kind-less or broken payloads are still refused", () => {
  const b = t.issue("p_a", "m1", 6 * 3600, "", "build");
  assert.equal(b.ticket.split(".")[2], mac(key, b.ticket.split(".")[1]!));
  assert.equal(b.expiresAt, sec() + 6 * 3600);
  assert.ok(t.verify(b.ticket, "p_a").ok);
  assert.deepEqual(t.verify(mint(key, { p: "p_a", m: "m1", e: sec() + 60, s: "" })), { ok: false, reason: "malformed" });
  assert.deepEqual(t.verify(mint(randomBytes(32), { p: "p_a", m: "m1", e: sec() + 60, s: "" })), { ok: false, reason: "bad-signature" });
  assert.equal(t.verify(`bpt1.${b64("not json")}.${mac(key, b64("not json"))}`).ok, false);
  // An RSA-signed build ticket is not one either (build tickets are HMAC only).
  assert.deepEqual(t.verify(serverSigned({ p: "p_a", m: "m1", e: sec() + 60, s: "", u: "build" })), { ok: false, reason: "bad-signature" });
  // A re-spelt signature (extra base64 character).
  const w = t.issue("p_a", "m1", 60, "", "world").ticket;
  assert.deepEqual(t.verify(`${w}A`), { ok: false, reason: "bad-signature" });
});

test("the signing key is kept in the database, made once", () => {
  const db = new Database(":memory:");
  const a = worldSigningKey(db);
  assert.match(a, /^-----BEGIN PRIVATE KEY-----/);
  assert.equal(worldSigningKey(db), a);
  assert.throws(() => new Tickets(key, Date.now, "not a key"));
});
