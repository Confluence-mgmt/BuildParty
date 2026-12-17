/**
 * T-24d: the game server's ticket check (games/_shared/net/net_util.gd,
 * verify_ticket) accepts exactly the world tickets the party server's own
 * Tickets class issues (server/auth/src/ticket.ts) and refuses its play-link
 * tickets, other parties' and expired ones. Other real-Godot tests sign with
 * a copy of the signer; this one fails if the two ever drift apart.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHmac, randomBytes } from "node:crypto";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { Tickets } from "../../../auth/src/ticket.ts";

const ROOT = resolve(import.meta.dirname, "../../../..");
const GODOT = process.env.GODOT;

test("Godot's verify_ticket agrees with the party server's Tickets", { skip: !GODOT && "no GODOT", timeout: 120_000 }, () => {
  const key = randomBytes(32);
  let now = Date.now();
  const tickets = new Tickets(key, () => now);
  const good = tickets.issue("p-one", "m-ana", 600, "src").ticket;
  const build = tickets.issue("p-one", "m-ana", 600, "src", "build").ticket;
  const other = tickets.issue("p-two", "m-ana", 600, "src").ticket;
  now -= 3_600_000;
  const expired = tickets.issue("p-one", "m-ana", 60, "src").ticket;
  now += 3_600_000;
  const forged = new Tickets(randomBytes(32)).issue("p-one", "m-ana", 600).ticket;
  // T-26b: signed with p-one's world key but for p-two (only a p-one world could make it): Godot checks the party.
  const payload = Buffer.from(JSON.stringify({ p: "p-two", m: "m-ana", e: Math.floor(now / 1000) + 600, s: "src", u: "world" })).toString("base64url");
  const signWorld = (body: object) => {
    const p = Buffer.from(JSON.stringify(body)).toString("base64url");
    return `bpt1.${p}.${createHmac("sha256", tickets.worldKey("p-one")).update("ticket").update("\0").update(p).digest().toString("base64url")}`;
  };
  const crossParty = `bpt1.${payload}.${createHmac("sha256", tickets.worldKey("p-one")).update("ticket").update("\0").update(payload).digest().toString("base64url")}`;
  const buildWithWorldKey = signWorld({ p: "p-one", m: "m-ana", e: Math.floor(now / 1000) + 600, s: "src", u: "build" });
  // The party server's own check agrees on each case.
  assert.equal(tickets.verify(good, "p-one").ok, true);
  assert.equal(tickets.verify(expired, "p-one").ok, false);
  const out = execFileSync(GODOT!, ["--headless", "--path", join(ROOT, "games/mp-smoke"), "-s", join(import.meta.dirname, "fixtures/verify_tickets.gd"), "--",
    // T-26b: a world is given its party's world key, never the ticket key.
    `--key=${tickets.worldKey("p-one").toString("base64url")}`, "--party=p-one", `--tickets=${[good, build, other, expired, forged, crossParty, buildWithWorldKey].join(",")}`], { encoding: "utf8" });
  const line = out.split("\n").find((l) => l.startsWith("PARITY "));
  assert.ok(line, out);
  const r = JSON.parse(line.slice(7)) as { ok: boolean; reason: string; member: string }[];
  assert.deepEqual(r.map((x) => [x.ok, x.reason, x.member]), [
    [true, "ok", "m-ana"],
    // A play-link ticket is signed with the ticket key, which the world does not have.
    [false, "bad-signature", ""],
    // Another party's ticket is signed with that party's world key.
    [false, "bad-signature", ""],
    [false, "expired", ""],
    [false, "bad-signature", ""],
    [false, "wrong-party", ""],
    [false, "not-a-world-ticket", ""],
  ]);
  // The ticket key itself no longer verifies a world ticket (what T-24d gave the world).
  const withTicketKey = execFileSync(GODOT!, ["--headless", "--path", join(ROOT, "games/mp-smoke"), "-s", join(import.meta.dirname, "fixtures/verify_tickets.gd"), "--",
    `--key=${key.toString("base64url")}`, "--party=p-one", `--tickets=${good}`], { encoding: "utf8" });
  assert.deepEqual((JSON.parse(withTicketKey.split("\n").find((l) => l.startsWith("PARITY "))!.slice(7)) as { reason: string }[]).map((x) => x.reason), ["bad-signature"]);
});
