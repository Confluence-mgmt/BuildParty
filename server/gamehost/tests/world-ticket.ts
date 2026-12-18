/**
 * T-24d test helper: world tickets signed exactly as server/auth/src/ticket.ts
 * signs them (T-32a format, PR 63 kinds), for tests that run real worlds
 * without the party server. The party server's own tickets reach real worlds
 * in make live-world-test and the T-26 world e2e.
 *
 * T-26c: world tickets are RSA-signed by the party server and worlds get only
 * the public key. One throwaway key pair per test process: pass
 * TEST_WORLD_VERIFY_KEY as LocalGameHost `worldVerifyKey`. Build tickets stay
 * HMAC-signed with the ticket key `key`.
 */
import { createHmac, createPrivateKey, createPublicKey, sign } from "node:crypto";
import { newWorldSigningKey } from "../../auth/src/ticket.ts";

/** The private key (PEM), for a test's own `new Tickets(key, undefined, TEST_WORLD_SIGNING_KEY)` stand-in of the party server. */
export const TEST_WORLD_SIGNING_KEY = newWorldSigningKey();
const PRIVATE = createPrivateKey(TEST_WORLD_SIGNING_KEY);
/** The public key (PEM) worlds check TEST tickets with. */
export const TEST_WORLD_VERIFY_KEY = createPublicKey(PRIVATE).export({ type: "spki", format: "pem" }).toString();
/** What a game host puts in BP_WORLD_KEY for it. */
export const TEST_WORLD_KEY_ENV = Buffer.from(TEST_WORLD_VERIFY_KEY, "utf8").toString("base64url");
/** For worlds whose clients keep one ticket for a whole long test (LocalGameHost `worldTicketMaxLifeS`). */
export const LONG_TEST_LIFE_S = 7 * 3600;

const b64 = (b: Buffer | string) => Buffer.from(b).toString("base64url");

/** A ticket for a raw payload, RSA-signed with the test key (what only the party server can make). */
export function signWorld(body: object, key = PRIVATE): string {
  const payload = b64(JSON.stringify(body));
  return `bpt1.${payload}.${b64(sign("sha256", Buffer.from(`ticket\0${payload}`), key))}`;
}

/** An HMAC ticket for a raw payload (build tickets; or what a world holding a shared key could once mint). */
export function signHmac(k: Buffer, body: object): string {
  const payload = b64(JSON.stringify(body));
  return `bpt1.${payload}.${b64(createHmac("sha256", k).update("ticket").update("\0").update(payload).digest())}`;
}

/**
 * A ticket for `member` of `party`, valid ttlSeconds (two minutes by default, as the party server issues
 * them; longer ones need a world started with worldTicketMaxLifeS). `key`: the ticket key, for build tickets.
 */
export function worldTicket(key: Buffer, party: string, member: string, ttlSeconds = 120, use = "world"): string {
  const body = { p: party, m: member, e: Math.floor(Date.now() / 1000) + ttlSeconds, s: "test", u: use };
  return use === "world" ? signWorld(body) : signHmac(key, body);
}
