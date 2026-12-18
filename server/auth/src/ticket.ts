/**
 * Signed member tickets and signed links (T-32a, decision 0032a).
 *
 * A ticket says "this is member M of party P until time E", signed by the
 * server with HMAC-SHA256. Anyone may know a member id; only the server can
 * make a ticket for it. Tickets travel where a bearer token cannot: in the
 * game world's WebSocket URL (/play/<partyId>?ticket=...), which the /play
 * proxy checks before it takes a connection slot.
 *
 * Format: `bpt1.<payload>.<mac>`, both base64url; payload is JSON
 * {p: partyId, m: memberId, e: expiry in epoch seconds, s: source, u: use}.
 * `s` names the token the ticket was made from (the start of its hash), so the
 * party server can refuse a ticket once that token is revoked. `u` is what it
 * opens: "world" (the world's WebSocket seat) or "build" (the party's play
 * links, which people copy and share), so one never works as the other.
 *
 * Signed links (`signPath`): `?exp=<epoch s>&sig=<mac>` for a path, so an
 * <img> can load a members-only file (call-out screenshots) without a header.
 *
 * T-26c: "world" tickets are signed with the server's RSA key (PKCS#1 v1.5,
 * SHA-256) and game servers get only its public key (worldVerifyKey), so
 * party code can check seats but never make one. A world ticket lives at most
 * WORLD_TICKET_TTL_SECONDS (+60 s of clock skew): one claiming longer is
 * refused. "build" tickets and links use the HMAC ticket key. (T-26b signed
 * world tickets with a per-party HMAC key the world held, so a world could
 * mint its own party's seats.)
 *
 * The key: TICKET_SECRET when set (32+ characters), else 32 random bytes kept
 * in the server's SQLite (table server_secrets), so tickets survive restarts.
 */
import { createHmac, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign, timingSafeEqual, verify, type KeyObject } from "node:crypto";
import type Database from "better-sqlite3";

export const TICKET_PREFIX = "bpt1.";
/** Default ticket life: a play session (play links; tests). */
export const TICKET_TTL_SECONDS = 12 * 60 * 60;
/**
 * T-24e: life of a world-seat ticket the party server hands a member (POST
 * /parties/:id/ticket, the party's `game` message). The world's client fetches
 * a fresh one right before every join and retry, so a copied ticket is only
 * good for two minutes and cannot take a member's seat after that.
 */
export const WORLD_TICKET_TTL_SECONDS = 2 * 60;

export interface Ticket {
  partyId: string;
  memberId: string;
  /** Epoch seconds. */
  expiresAt: number;
  /** The token it was made from (prefix of its SHA-256 hash); "" for none. */
  source: string;
  /** What it opens: "world" (the /play WebSocket seat) or "build" (a party's play links). */
  use: TicketUse;
}

export type TicketUse = "world" | "build";

export type TicketCheck = { ok: true; ticket: Ticket } | { ok: false; reason: "malformed" | "bad-signature" | "expired" | "wrong-party" | "too-long" };

/** T-26c: slack for clocks when checking that a world ticket claims no more than its life. */
export const WORLD_TICKET_SKEW_SECONDS = 60;

const b64 = (b: Buffer | string) => Buffer.from(b).toString("base64url");

function mac(key: Buffer, purpose: string, data: string): Buffer {
  return createHmac("sha256", key).update(purpose).update("\0").update(data).digest();
}

function sameMac(a: Buffer, b: string): boolean {
  let other: Buffer;
  try {
    other = Buffer.from(b, "base64url");
  } catch {
    return false;
  }
  // Only the exact spelling: base64url decoding forgives extra or odd characters,
  // and callers count tickets by their text (T-32a per-seat caps).
  return other.length === a.length && other.toString("base64url") === b && timingSafeEqual(a, other);
}

/** The signing key: TICKET_SECRET, else one random key stored in the database. */
export function ticketKey(sqlite: Database.Database | undefined, env: { TICKET_SECRET?: string } = process.env): Buffer {
  const fromEnv = env.TICKET_SECRET?.trim();
  if (fromEnv) {
    if (fromEnv.length < 32) throw new Error("TICKET_SECRET must be at least 32 characters");
    return Buffer.from(fromEnv, "utf8");
  }
  if (!sqlite) return randomBytes(32);
  sqlite.exec("CREATE TABLE IF NOT EXISTS server_secrets (name TEXT PRIMARY KEY, value TEXT NOT NULL)");
  sqlite.prepare("INSERT OR IGNORE INTO server_secrets (name, value) VALUES ('ticket-key', ?)").run(randomBytes(32).toString("base64url"));
  const row = sqlite.prepare("SELECT value FROM server_secrets WHERE name = 'ticket-key'").get() as { value: string };
  return Buffer.from(row.value, "base64url");
}

/** T-26c: a new RSA-2048 private key for world tickets, PEM (PKCS#8). */
export function newWorldSigningKey(): string {
  return generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" }).toString();
}

/** T-26c: the world-ticket signing key kept in the server's SQLite (made once), or a fresh one without a database. */
export function worldSigningKey(sqlite: Database.Database | undefined): string {
  if (!sqlite) return newWorldSigningKey();
  sqlite.exec("CREATE TABLE IF NOT EXISTS server_secrets (name TEXT PRIMARY KEY, value TEXT NOT NULL)");
  const get = () => sqlite.prepare("SELECT value FROM server_secrets WHERE name = 'world-rsa'").get() as { value: string } | undefined;
  const have = get();
  if (have) return have.value;
  sqlite.prepare("INSERT OR IGNORE INTO server_secrets (name, value) VALUES ('world-rsa', ?)").run(newWorldSigningKey());
  return get()!.value;
}

const worldData = (payload: string) => Buffer.from(`ticket\0${payload}`, "utf8");

export class Tickets {
  private readonly worldPrivate: KeyObject;
  private readonly worldPublic: KeyObject;

  /** worldKeyPem: the RSA private key world tickets are signed with (worldSigningKey); a fresh one when omitted. */
  constructor(
    private readonly key: Buffer,
    private readonly now: () => number = () => Date.now(),
    worldKeyPem: string = newWorldSigningKey(),
  ) {
    if (key.length < 16) throw new Error("ticket key too short");
    this.worldPrivate = createPrivateKey(worldKeyPem);
    if (this.worldPrivate.asymmetricKeyType !== "rsa") throw new Error("world ticket key must be RSA");
    this.worldPublic = createPublicKey(this.worldPrivate);
  }

  /** T-26c: what every game server checks world tickets with (PEM, SPKI): public, it signs nothing. */
  worldVerifyKey(): string {
    return this.worldPublic.export({ type: "spki", format: "pem" }).toString();
  }

  private nowSeconds(): number {
    return Math.floor(this.now() / 1000);
  }

  /** A world ticket lives at most WORLD_TICKET_TTL_SECONDS (a longer ttl is cut to it). */
  issue(partyId: string, memberId: string, ttlSeconds = TICKET_TTL_SECONDS, source = "", use: TicketUse = "world"): { ticket: string; expiresAt: number } {
    const ttl = Math.max(1, Math.floor(use === "world" ? Math.min(ttlSeconds, WORLD_TICKET_TTL_SECONDS) : ttlSeconds));
    const expiresAt = this.nowSeconds() + ttl;
    const payload = b64(JSON.stringify({ p: partyId, m: memberId, e: expiresAt, s: source, u: use }));
    const sig = use === "world" ? sign("sha256", worldData(payload), this.worldPrivate) : mac(this.key, "ticket", payload);
    return { ticket: `${TICKET_PREFIX}${payload}.${b64(sig)}`, expiresAt };
  }

  /**
   * Checks signature, expiry and (when given) the party. `ignoreExpiry`: for a
   * connection that was let in while its ticket was valid (T-24e: the /play
   * proxy's revoke recheck must not close every seat older than two minutes).
   */
  verify(ticket: string, partyId?: string, opts: { ignoreExpiry?: boolean } = {}): TicketCheck {
    if (typeof ticket !== "string" || !ticket.startsWith(TICKET_PREFIX) || ticket.length > 1024) return { ok: false, reason: "malformed" };
    const [payload, sig, ...rest] = ticket.slice(TICKET_PREFIX.length).split(".");
    if (!payload || !sig || rest.length) return { ok: false, reason: "malformed" };
    // The payload names the party and use, which pick the key (T-26b): read it first, trust it only once the MAC matches.
    let body: { p?: unknown; m?: unknown; e?: unknown; s?: unknown; u?: unknown };
    try {
      body = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as typeof body;
    } catch {
      return { ok: false, reason: "malformed" };
    }
    if (!body || typeof body !== "object") return { ok: false, reason: "malformed" };
    // A ticket must say what it opens (tickets from before kinds existed are refused).
    if (typeof body.p !== "string" || typeof body.m !== "string" || typeof body.e !== "number" || (body.u !== "world" && body.u !== "build")) {
      return sameMac(mac(this.key, "ticket", payload), sig) ? { ok: false, reason: "malformed" } : { ok: false, reason: "bad-signature" };
    }
    if (!(body.u === "world" ? this.worldSigned(payload, sig) : sameMac(mac(this.key, "ticket", payload), sig))) return { ok: false, reason: "bad-signature" };
    // T-26c: a world ticket claiming a longer life than the server ever gives is not one of ours.
    if (body.u === "world" && body.e > this.nowSeconds() + WORLD_TICKET_TTL_SECONDS + WORLD_TICKET_SKEW_SECONDS) return { ok: false, reason: "too-long" };
    if (!opts.ignoreExpiry && body.e <= this.nowSeconds()) return { ok: false, reason: "expired" };
    if (partyId !== undefined && body.p !== partyId) return { ok: false, reason: "wrong-party" };
    return { ok: true, ticket: { partyId: body.p, memberId: body.m, expiresAt: body.e, source: typeof body.s === "string" ? body.s : "", use: body.u } };
  }

  private worldSigned(payload: string, sig: string): boolean {
    if (!/^[A-Za-z0-9_-]+$/.test(sig)) return false;
    const raw = Buffer.from(sig, "base64url");
    // Only the exact spelling (callers count tickets by their text).
    if (raw.toString("base64url") !== sig) return false;
    try {
      return verify("sha256", worldData(payload), this.worldPublic, raw);
    } catch {
      return false;
    }
  }

  /**
   * `exp=...&sig=...` for a path (no query), valid for ttlSeconds. With
   * roundToSeconds, the expiry is rounded up to that window, so the same link
   * comes back for a while (browsers keep their cached copy).
   */
  signPath(path: string, ttlSeconds: number, roundToSeconds = 0): string {
    let exp = this.nowSeconds() + Math.max(1, Math.floor(ttlSeconds));
    if (roundToSeconds > 0) exp = Math.ceil(exp / roundToSeconds) * roundToSeconds;
    return `exp=${exp}&sig=${b64(mac(this.key, "path", `${path}\n${exp}`))}`;
  }

  /**
   * A signature for a path that does not expire (a capability link, for
   * files shown on the members-only Board: style frames). The Board keeps
   * the URL, so it has to keep working.
   */
  signForever(path: string): string {
    return b64(mac(this.key, "cap", path)).slice(0, 32);
  }

  checkForever(path: string, sig: unknown): boolean {
    if (typeof sig !== "string" || sig.length !== 32) return false;
    const want = Buffer.from(b64(mac(this.key, "cap", path)).slice(0, 32));
    const got = Buffer.from(sig);
    return got.length === want.length && timingSafeEqual(got, want);
  }

  /** True when exp/sig sign this path and have not expired. */
  checkPath(path: string, exp: unknown, sig: unknown): boolean {
    if (typeof exp !== "string" || typeof sig !== "string" || !/^\d{1,12}$/.test(exp)) return false;
    if (Number(exp) <= this.nowSeconds()) return false;
    return sameMac(mac(this.key, "path", `${path}\n${exp}`), sig);
  }
}

export const isTicket = (s: unknown): s is string => typeof s === "string" && s.startsWith(TICKET_PREFIX);
