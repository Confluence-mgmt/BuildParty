/**
 * T-24d test helper: a world ticket signed exactly as server/auth/src/ticket.ts
 * signs one (T-32a format, PR 63 kinds), for tests that run real worlds with a
 * ticket key (LocalGameHost `ticketKey`) without the party server. The party
 * server's own tickets reach real worlds in make live-world-test and the T-26
 * world e2e.
 */
import { createHmac } from "node:crypto";

export function worldTicket(key: Buffer, party: string, member: string, ttlSeconds = 3600, use = "world"): string {
  const payload = Buffer.from(JSON.stringify({ p: party, m: member, e: Math.floor(Date.now() / 1000) + ttlSeconds, s: "test", u: use })).toString("base64url");
  const mac = createHmac("sha256", key).update("ticket").update("\0").update(payload).digest().toString("base64url");
  return `bpt1.${payload}.${mac}`;
}
