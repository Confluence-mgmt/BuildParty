/**
 * T-24d test helper: a world ticket signed exactly as server/auth/src/ticket.ts
 * signs one (T-32a format, PR 63 kinds), for tests that run real worlds with a
 * ticket key (LocalGameHost `ticketKey`) without the party server. The party
 * server's own tickets reach real worlds in make live-world-test and the T-26
 * world e2e.
 */
import { createHmac } from "node:crypto";
import { worldTicketKey } from "../../auth/src/worldkey.ts";

/** T-26b: `key` is the party server's ticket key; world tickets are signed with the party's world key derived from it. */
export function worldTicket(key: Buffer, party: string, member: string, ttlSeconds = 3600, use = "world"): string {
  const payload = Buffer.from(JSON.stringify({ p: party, m: member, e: Math.floor(Date.now() / 1000) + ttlSeconds, s: "test", u: use })).toString("base64url");
  const signing = use === "world" ? worldTicketKey(key, party) : key;
  const mac = createHmac("sha256", signing).update("ticket").update("\0").update(payload).digest().toString("base64url");
  return `bpt1.${payload}.${mac}`;
}

/** T-26b: a world ticket signed with exactly `signing` (e.g. one party's world key, for another party). */
export function worldTicketSignedWith(signing: Buffer, party: string, member: string, ttlSeconds = 3600): string {
  const payload = Buffer.from(JSON.stringify({ p: party, m: member, e: Math.floor(Date.now() / 1000) + ttlSeconds, s: "test", u: "world" })).toString("base64url");
  return `bpt1.${payload}.${createHmac("sha256", signing).update("ticket").update("\0").update(payload).digest().toString("base64url")}`;
}
