// T-24e: world-seat tickets are short-lived (two minutes) and refused once
// expired; the revoke recheck may look past expiry, nothing else does.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { Tickets, WORLD_TICKET_TTL_SECONDS } from "../src/ticket.ts";

test("a world ticket lives two minutes, then is refused as expired", () => {
  assert.equal(WORLD_TICKET_TTL_SECONDS, 120);
  let now = 1_800_000_000_000;
  const t = new Tickets(randomBytes(32), () => now);
  const { ticket, expiresAt } = t.issue("p1", "m-ana", WORLD_TICKET_TTL_SECONDS, "src", "world");
  assert.equal(expiresAt, now / 1000 + 120);
  assert.equal(t.verify(ticket, "p1").ok, true);
  now += 119_000;
  assert.equal(t.verify(ticket, "p1").ok, true, "still good at 1:59");
  now += 1_000;
  assert.deepEqual(t.verify(ticket, "p1"), { ok: false, reason: "expired" });
  now += 60 * 60_000;
  assert.deepEqual(t.verify(ticket, "p1"), { ok: false, reason: "expired" }, "a replay an hour later too");
});

test("ignoreExpiry skips only the expiry check", () => {
  let now = 1_800_000_000_000;
  const t = new Tickets(randomBytes(32), () => now);
  const { ticket } = t.issue("p1", "m-ana", WORLD_TICKET_TTL_SECONDS, "src", "world");
  now += 10 * 60_000;
  const r = t.verify(ticket, "p1", { ignoreExpiry: true });
  assert.equal(r.ok, true);
  assert.deepEqual(t.verify(ticket, "p2", { ignoreExpiry: true }), { ok: false, reason: "wrong-party" });
  const other = new Tickets(randomBytes(32), () => now);
  assert.deepEqual(other.verify(ticket, "p1", { ignoreExpiry: true }), { ok: false, reason: "bad-signature" });
  const [head, payload] = ticket.split(".");
  assert.equal(t.verify(`${head}.${payload}.AAAA`, "p1", { ignoreExpiry: true }).ok, false, "a bad MAC is still refused");
});
