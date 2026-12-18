/**
 * T-24d: the game server's ticket check (games/_shared/net/net_util.gd,
 * verify_ticket) accepts exactly the world tickets the party server's own
 * Tickets class issues (server/auth/src/ticket.ts) and refuses its play-link
 * tickets, other parties' and expired ones. Other real-Godot tests sign with
 * a copy of the signer; this one fails if the two ever drift apart.
 * T-26c: world tickets are RSA-signed and the world holds the public key
 * only; HMAC tickets a world could once mint, a changed member and a ticket
 * claiming more than a world ticket's life are refused on both sides.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHmac, createPrivateKey, randomBytes, sign } from "node:crypto";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { newWorldSigningKey, Tickets } from "../../../auth/src/ticket.ts";

const ROOT = resolve(import.meta.dirname, "../../../..");
const GODOT = process.env.GODOT;

test("Godot's verify_ticket agrees with the party server's Tickets", { skip: !GODOT && "no GODOT", timeout: 120_000 }, () => {
  const key = randomBytes(32);
  let now = Date.now();
  const pem = newWorldSigningKey();
  const tickets = new Tickets(key, () => now, pem);
  const good = tickets.issue("p-one", "m-ana", 600, "src").ticket;
  const build = tickets.issue("p-one", "m-ana", 600, "src", "build").ticket;
  const other = tickets.issue("p-two", "m-ana", 600, "src").ticket;
  now -= 3_600_000;
  const expired = tickets.issue("p-one", "m-ana", 60, "src").ticket;
  now += 3_600_000;
  const forged = new Tickets(randomBytes(32)).issue("p-one", "m-ana", 600).ticket;
  const sec = Math.floor(now / 1000);
  const b64 = (b: Buffer | string) => Buffer.from(b).toString("base64url");
  // Made with the server's own private key: what only the party server can do.
  const serverSigned = (body: object) => {
    const p = b64(JSON.stringify(body));
    return `bpt1.${p}.${b64(sign("sha256", Buffer.from(`ticket\0${p}`), createPrivateKey(pem)))}`;
  };
  // T-26b: what a world holding an HMAC world key could mint (its world key, or the ticket key itself).
  const hmacSigned = (k: Buffer, body: object) => {
    const p = b64(JSON.stringify(body));
    return `bpt1.${p}.${b64(createHmac("sha256", k).update("ticket").update("\0").update(p).digest())}`;
  };
  const minted = hmacSigned(createHmac("sha256", key).update("bp-world-key-v1").update("\0").update("p-one").digest(), { p: "p-one", m: "m-ben", e: sec + 60, s: "src", u: "world" });
  const mintedWithTicketKey = hmacSigned(key, { p: "p-one", m: "m-ben", e: sec + 60, s: "src", u: "world" });
  // Spot-check of PRs 67/68 finding 4: another member in the payload, the signature kept; and a ticket claiming a day.
  const forgedMember = `bpt1.${b64(JSON.stringify({ ...JSON.parse(Buffer.from(good.split(".")[1]!, "base64url").toString()), m: "m-ben" }))}.${good.split(".")[2]}`;
  const tooLong = serverSigned({ p: "p-one", m: "m-ana", e: sec + 86_400, s: "src", u: "world" });
  const buildKind = serverSigned({ p: "p-one", m: "m-ana", e: sec + 60, s: "src", u: "build" });
  // The party server's own check agrees on each case.
  assert.equal(tickets.verify(good, "p-one").ok, true);
  assert.equal(tickets.verify(expired, "p-one").ok, false);
  assert.deepEqual(tickets.verify(tooLong, "p-one"), { ok: false, reason: "too-long" });
  assert.deepEqual(tickets.verify(forgedMember, "p-one"), { ok: false, reason: "bad-signature" });
  assert.deepEqual(tickets.verify(minted, "p-one"), { ok: false, reason: "bad-signature" });
  const all = [good, build, other, expired, forged, minted, mintedWithTicketKey, forgedMember, tooLong, buildKind];
  const run = (k: string, list: string[]) => {
    const out = execFileSync(GODOT!, ["--headless", "--path", join(ROOT, "games/mp-smoke"), "-s", join(import.meta.dirname, "fixtures/verify_tickets.gd"), "--",
      `--key=${k}`, "--party=p-one", `--tickets=${list.join(",")}`], { encoding: "utf8" });
    const line = out.split("\n").find((l) => l.startsWith("PARITY "));
    assert.ok(line, out);
    return JSON.parse(line.slice(7)) as { ok: boolean; reason: string; member: string }[];
  };
  // T-26c: a world is given the public key only (base64url of its PEM), as the game host passes it.
  const r = run(b64(tickets.worldVerifyKey()), all);
  assert.deepEqual(r.map((x) => [x.ok, x.reason, x.member]), [
    [true, "ok", "m-ana"],
    // A play-link ticket is HMAC-signed with the ticket key, which the world does not have.
    [false, "bad-signature", ""],
    // Another party's ticket: same server key, so the party check refuses it.
    [false, "wrong-party", ""],
    [false, "expired", ""],
    // Another server's key.
    [false, "bad-signature", ""],
    // T-26b-style HMAC tickets a world could mint: never accepted now.
    [false, "bad-signature", ""],
    [false, "bad-signature", ""],
    [false, "bad-signature", ""],
    [false, "too-long", ""],
    [false, "not-a-world-ticket", ""],
  ]);
  // No shared key works as a world key any more: not the ticket key (T-24d), not a party's HMAC world key (T-26b), not the private key.
  for (const k of [key, createHmac("sha256", key).update("bp-world-key-v1").update("\0").update("p-one").digest(), Buffer.from(pem)]) {
    assert.deepEqual(run(b64(k), [good]).map((x) => x.reason), ["no key"]);
  }
});
