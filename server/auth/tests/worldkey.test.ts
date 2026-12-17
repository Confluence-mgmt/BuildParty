// T-26b: world tickets are signed with a per-party key derived from the ticket
// key, so a party's game server (which runs party-written code) never holds
// the ticket key itself, and its key opens only that party's world seats.
import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import { test } from "node:test";
import { Tickets } from "../src/ticket.ts";
import { worldTicketKey } from "../src/worldkey.ts";

const key = randomBytes(32);
const t = new Tickets(key);
const b64 = (b: Buffer | string) => Buffer.from(b).toString("base64url");
const mac = (k: Buffer, data: string) => b64(createHmac("sha256", k).update("ticket").update("\0").update(data).digest());
/** A ticket made by hand: what a game server holding `k` could mint. */
function mint(k: Buffer, body: Record<string, unknown>): string {
  const payload = b64(JSON.stringify(body));
  return `bpt1.${payload}.${mac(k, payload)}`;
}
const exp = () => Math.floor(Date.now() / 1000) + 600;

test("each party's world key is its own and is not the ticket key", () => {
  const a = t.worldKey("p_a");
  assert.equal(a.length, 32);
  assert.ok(!a.equals(key));
  assert.ok(!a.equals(t.worldKey("p_b")));
  assert.ok(a.equals(worldTicketKey(key, "p_a")), "the game host derives the same key");
});

test("world tickets are signed with the party's world key and still verify", () => {
  const { ticket } = t.issue("p_a", "m1", 600, "src", "world");
  const payload = ticket.split(".")[1]!;
  assert.equal(ticket.split(".")[2], mac(t.worldKey("p_a"), payload), "what the world checks with its own key");
  const r = t.verify(ticket, "p_a");
  assert.ok(r.ok && r.ticket.memberId === "m1" && r.ticket.use === "world");
});

test("a world key cannot mint for another party or a build ticket; the ticket key no longer signs world tickets", () => {
  const worldA = t.worldKey("p_a");
  assert.equal(t.verify(mint(worldA, { p: "p_a", m: "m1", e: exp(), s: "", u: "world" }), "p_a").ok, true, "its own party's seat: what it may do anyway");
  assert.deepEqual(t.verify(mint(worldA, { p: "p_b", m: "m1", e: exp(), s: "", u: "world" })), { ok: false, reason: "bad-signature" });
  assert.deepEqual(t.verify(mint(worldA, { p: "p_a", m: "m1", e: exp(), s: "", u: "build" })), { ok: false, reason: "bad-signature" });
  assert.deepEqual(t.verify(mint(key, { p: "p_a", m: "m1", e: exp(), s: "", u: "world" })), { ok: false, reason: "bad-signature" });
});

test("build tickets keep the ticket key; kind-less or broken payloads are still refused", () => {
  const b = t.issue("p_a", "m1", 600, "", "build").ticket;
  assert.equal(b.split(".")[2], mac(key, b.split(".")[1]!));
  assert.ok(t.verify(b, "p_a").ok);
  assert.deepEqual(t.verify(mint(key, { p: "p_a", m: "m1", e: exp(), s: "" })), { ok: false, reason: "malformed" });
  assert.deepEqual(t.verify(mint(randomBytes(32), { p: "p_a", m: "m1", e: exp(), s: "" })), { ok: false, reason: "bad-signature" });
  assert.equal(t.verify(`bpt1.${b64("not json")}.${mac(key, b64("not json"))}`).ok, false);
});
