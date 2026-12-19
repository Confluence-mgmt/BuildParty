/**
 * Storage (T-10): SQLite through Drizzle ORM (decision 0009). Column types are
 * plain text and integers so the schema moves to Postgres as a config change.
 *
 * - parties: one row per party with its latest snapshot (BoardState JSON) and
 *   the event seq that snapshot includes.
 * - events: append-only log of every accepted Board action, replayed on top of
 *   the snapshot when a party is restored.
 * - invites, member_tokens: secrets are stored as SHA-256 hashes only.
 * - buddy_memory: each member's buddy record (summary, last turns, stage) as
 *   JSON, so buddies survive a restart (T-15).
 */
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { createHash, randomBytes } from "node:crypto";
import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { and, asc, eq, gt, isNull } from "drizzle-orm";
import { integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";
import type { BoardState } from "@buildparty/protocol";
import { isTicket, ticketKey, Tickets, worldSigningKey, type TicketUse } from "../../auth/src/ticket.ts";

export const parties = sqliteTable("parties", {
  id: text("id").primaryKey(),
  hostTokenHash: text("host_token_hash").notNull(),
  createdAt: integer("created_at").notNull(),
  snapshot: text("snapshot").notNull(),
  snapshotSeq: integer("snapshot_seq").notNull(),
  lastSeq: integer("last_seq").notNull(),
});

export const events = sqliteTable(
  "events",
  {
    partyId: text("party_id").notNull(),
    seq: integer("seq").notNull(),
    action: text("action").notNull(),
    input: text("input").notNull(),
    at: integer("at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.partyId, t.seq] })],
);

export const invites = sqliteTable("invites", {
  tokenHash: text("token_hash").primaryKey(),
  partyId: text("party_id").notNull(),
  createdAt: integer("created_at").notNull(),
  expiresAt: integer("expires_at"),
  revokedAt: integer("revoked_at"),
});

export const memberTokens = sqliteTable("member_tokens", {
  tokenHash: text("token_hash").primaryKey(),
  partyId: text("party_id").notNull(),
  memberId: text("member_id").notNull(),
  createdAt: integer("created_at").notNull(),
  /** T-32a: the browser or device that holds it (the bp_device cookie); null for a token from a guest join. */
  deviceId: text("device_id"),
  /** T-32a: a short device description for "My devices" (from the User-Agent). */
  label: text("label"),
  /** T-32a: last time the token was used (join, route): eviction is least recently used first. */
  lastUsedAt: integer("last_used_at"),
});

export const buddyMemory = sqliteTable(
  "buddy_memory",
  {
    partyId: text("party_id").notNull(),
    memberId: text("member_id").notNull(),
    record: text("record").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.partyId, t.memberId] })],
);

/** Kept in step with the Drizzle tables above (a test round-trips every table). */
const DDL = `
CREATE TABLE IF NOT EXISTS parties (
  id TEXT PRIMARY KEY,
  host_token_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  snapshot TEXT NOT NULL,
  snapshot_seq INTEGER NOT NULL,
  last_seq INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS events (
  party_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  action TEXT NOT NULL,
  input TEXT NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY (party_id, seq)
);
CREATE TABLE IF NOT EXISTS invites (
  token_hash TEXT PRIMARY KEY,
  party_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER,
  revoked_at INTEGER
);
CREATE INDEX IF NOT EXISTS invites_party ON invites (party_id);
CREATE TABLE IF NOT EXISTS member_tokens (
  token_hash TEXT PRIMARY KEY,
  party_id TEXT NOT NULL,
  member_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  device_id TEXT,
  label TEXT,
  last_used_at INTEGER
);
CREATE TABLE IF NOT EXISTS buddy_memory (
  party_id TEXT NOT NULL,
  member_id TEXT NOT NULL,
  record TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (party_id, member_id)
);
`;

/**
 * The party store's tables (T-10), idempotent. T-44: migration 1 of
 * migrate.ts; a later schema change is a new numbered migration there.
 */
export function ensureSchema(sqlite: Database.Database): void {
  sqlite.exec(DDL);
  // T-32a: member_tokens from before devices get the new columns.
  const cols = new Set((sqlite.prepare("PRAGMA table_info(member_tokens)").all() as { name: string }[]).map((c) => c.name));
  for (const [c, type] of [["device_id", "TEXT"], ["label", "TEXT"], ["last_used_at", "INTEGER"]] as const) {
    if (!cols.has(c)) sqlite.exec(`ALTER TABLE member_tokens ADD COLUMN ${c} ${type}`);
  }
  sqlite.exec("CREATE INDEX IF NOT EXISTS member_tokens_member ON member_tokens (party_id, member_id)");
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** T-32a: what a ticket records about its source token (start of its hash). */
export function ticketSource(token: string): string {
  return hashToken(token).slice(0, 24);
}

/** 32 random bytes, base64url: unguessable invite, host and member tokens. */
export function newToken(): string {
  return randomBytes(32).toString("base64url");
}

/**
 * Devices (or browsers) a member can stay signed in on. T-32a: one token per
 * device (a new one replaces that device's old one); past the cap the least
 * recently used token goes, never one that is connected right now.
 */
export const MAX_MEMBER_TOKENS = 5;

/** One signed-in device of a member (T-32a "My devices"). */
export interface MemberDevice {
  /** Stable handle for revoking: the device id, or "t-" plus the start of the token's hash (a guest join). */
  id: string;
  deviceId: string | null;
  label: string | null;
  createdAt: number;
  lastUsedAt: number;
  /** Connected to the party right now. */
  active: boolean;
}

export interface MemberTokenOptions {
  deviceId?: string;
  label?: string;
}

export interface StoredEvent {
  seq: number;
  action: string;
  input: unknown;
}

export interface InviteInfo {
  partyId: string;
  createdAt: number;
  expiresAt: number | null;
  revokedAt: number | null;
}

export type InviteCheck = { ok: true; partyId: string; expiresAt: number | null } | { ok: false; reason: "unknown" | "revoked" | "expired" };

/** Who a credential (member token, host token or signed ticket) is in a party. */
export interface Seat {
  /** The member; undefined for the host token (the caller maps it to the host's member id). */
  memberId?: string;
  host: boolean;
  via: "member-token" | "host-token";
}

export class Store {
  readonly sqlite: Database.Database;
  readonly db: BetterSQLite3Database;
  /** T-32a: signed member tickets (key from TICKET_SECRET or this database). */
  readonly tickets: Tickets;
  /** T-32a: the HMAC key `tickets` signs build tickets and links with (world tickets: an RSA key, also in this database). */
  readonly ticketKey: Buffer;

  constructor(path: string, private now: () => number = () => Date.now()) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.sqlite = new Database(path);
    this.sqlite.pragma("journal_mode = WAL");
    this.sqlite.pragma("synchronous = NORMAL");
    // T-44: boot runs this as migration 1 first (migrate.ts). A Store opened on a
    // database that never migrated (tests, tools, :memory:) makes the baseline itself;
    // a migrated one is left to its migrations, so a later one is never undone here.
    const migrated = this.sqlite.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'").get();
    if (!migrated) ensureSchema(this.sqlite);
    this.db = drizzle(this.sqlite);
    this.ticketKey = ticketKey(this.sqlite);
    this.tickets = new Tickets(this.ticketKey, now, worldSigningKey(this.sqlite));
  }

  /**
   * T-32a: the seat behind a bearer credential: the host token or a member
   * token. Undefined otherwise. Signed tickets are refused here: they travel
   * in URLs (the world's WebSocket address), so they only open /play (see
   * playTicket) and never the party's API routes.
   */
  seatOf(partyId: string, credential: string): Seat | undefined {
    if (!credential || isTicket(credential) || !this.hasParty(partyId)) return undefined;
    if (this.isHostToken(partyId, credential)) return { host: true, via: "host-token" };
    const memberId = this.memberForToken(partyId, credential);
    return memberId ? { memberId, host: false, via: "member-token" } : undefined;
  }

  /**
   * T-32a: a /play ticket for a seat, bound to the token it came from (the
   * host token or a member token). Revoking that token voids the ticket.
   */
  issueTicket(partyId: string, memberId: string, sourceToken: string, ttlSeconds?: number, use: TicketUse = "world"): { ticket: string; expiresAt: number } {
    return this.tickets.issue(partyId, memberId, ttlSeconds, ticketSource(sourceToken), use);
  }

  /**
   * T-32a: true when the ticket is signed for this party, not expired, and its
   * source token is still live (a member token of that member, or the host
   * token). Used by the /play proxy only.
   */
  /** T-32a: the party of a live play-link ("build") ticket, else undefined. */
  ticketParty(ticket: string): string | undefined {
    const t = this.tickets.verify(ticket);
    return t.ok && this.hasParty(t.ticket.partyId) && this.playTicket(t.ticket.partyId, ticket, "build") ? t.ticket.partyId : undefined;
  }

  /**
   * T-32a: the member a live world ticket seats (the /play proxy caps connections per member), else undefined.
   * T-24e: `ignoreExpiry` for the revoke recheck of connections already in (world tickets last two minutes).
   */
  worldSeat(partyId: string, ticket: string, opts: { ignoreExpiry?: boolean } = {}): string | undefined {
    if (!this.playTicket(partyId, ticket, "world", opts)) return undefined;
    const t = this.tickets.verify(ticket, partyId, opts);
    return t.ok ? t.ticket.memberId : undefined;
  }

  playTicket(partyId: string, ticket: string, use: TicketUse = "world", opts: { ignoreExpiry?: boolean } = {}): boolean {
    const t = this.tickets.verify(ticket, partyId, opts);
    if (!t.ok || !t.ticket.source || t.ticket.use !== use) return false;
    const src = t.ticket.source;
    const host = this.db.select({ h: parties.hostTokenHash }).from(parties).where(eq(parties.id, partyId)).get();
    if (host && host.h.startsWith(src)) {
      // T-26c (spot-check of PRs 67/68): a ticket made from the host token seats the host member only.
      const row = this.sqlite.prepare("SELECT json_extract(snapshot, '$.party.hostId') AS h FROM parties WHERE id = ?").get(partyId) as { h: string | null } | undefined;
      return typeof row?.h === "string" && row.h === t.ticket.memberId;
    }
    const row = this.sqlite
      .prepare("SELECT 1 AS x FROM member_tokens WHERE party_id = ? AND member_id = ? AND substr(token_hash, 1, ?) = ?")
      .get(partyId, t.ticket.memberId, src.length, src);
    return row !== undefined;
  }

  isSeat(partyId: string, credential: string): boolean {
    return this.seatOf(partyId, credential) !== undefined;
  }

  close(): void {
    this.sqlite.close();
  }

  createParty(id: string, hostToken: string, snapshot: BoardState): void {
    this.db
      .insert(parties)
      .values({ id, hostTokenHash: hashToken(hostToken), createdAt: this.now(), snapshot: JSON.stringify(snapshot), snapshotSeq: 0, lastSeq: 0 })
      .run();
  }

  partyIds(): string[] {
    return this.db.select({ id: parties.id }).from(parties).orderBy(asc(parties.createdAt)).all().map((r) => r.id);
  }

  hasParty(id: string): boolean {
    return this.db.select({ id: parties.id }).from(parties).where(eq(parties.id, id)).get() !== undefined;
  }

  isHostToken(partyId: string, token: string): boolean {
    const row = this.db.select({ h: parties.hostTokenHash }).from(parties).where(eq(parties.id, partyId)).get();
    return row !== undefined && row.h === hashToken(token);
  }

  /** The snapshot and every event after it, in order. */
  load(partyId: string): { snapshot: BoardState; snapshotSeq: number; lastSeq: number; events: StoredEvent[] } | undefined {
    const row = this.db.select().from(parties).where(eq(parties.id, partyId)).get();
    if (!row) return undefined;
    const evs = this.db
      .select()
      .from(events)
      .where(and(eq(events.partyId, partyId), gt(events.seq, row.snapshotSeq)))
      .orderBy(asc(events.seq))
      .all()
      .map((e) => ({ seq: e.seq, action: e.action, input: JSON.parse(e.input) as unknown }));
    return { snapshot: JSON.parse(row.snapshot) as BoardState, snapshotSeq: row.snapshotSeq, lastSeq: row.lastSeq, events: evs };
  }

  /** Appends one accepted event; with `snapshot`, also stores the state after it. */
  append(partyId: string, seq: number, action: string, input: unknown, snapshot?: BoardState): void {
    const at = this.now();
    this.sqlite.transaction(() => {
      this.db.insert(events).values({ partyId, seq, action, input: JSON.stringify(input), at }).run();
      const set = snapshot ? { lastSeq: seq, snapshot: JSON.stringify(snapshot), snapshotSeq: seq } : { lastSeq: seq };
      this.db.update(parties).set(set).where(eq(parties.id, partyId)).run();
    })();
  }

  eventCount(partyId: string): number {
    return this.db.select({ seq: events.seq }).from(events).where(eq(events.partyId, partyId)).all().length;
  }

  createInvite(partyId: string, token: string, ttlSeconds?: number): InviteInfo {
    const createdAt = this.now();
    const expiresAt = ttlSeconds ? createdAt + ttlSeconds * 1000 : null;
    this.db.insert(invites).values({ tokenHash: hashToken(token), partyId, createdAt, expiresAt, revokedAt: null }).run();
    return { partyId, createdAt, expiresAt, revokedAt: null };
  }

  checkInvite(token: string): InviteCheck {
    const row = this.db.select().from(invites).where(eq(invites.tokenHash, hashToken(token))).get();
    if (!row) return { ok: false, reason: "unknown" };
    if (row.revokedAt !== null) return { ok: false, reason: "revoked" };
    if (row.expiresAt !== null && row.expiresAt <= this.now()) return { ok: false, reason: "expired" };
    return { ok: true, partyId: row.partyId, expiresAt: row.expiresAt };
  }

  /** UI-2: pushes a live invite's expiry out to now + ttl (room-code invites live only while the code is renewed). */
  renewInvite(partyId: string, token: string, ttlSeconds: number): boolean {
    const r = this.db
      .update(invites)
      .set({ expiresAt: this.now() + ttlSeconds * 1000 })
      .where(and(eq(invites.tokenHash, hashToken(token)), eq(invites.partyId, partyId), isNull(invites.revokedAt)))
      .run();
    return r.changes > 0 && this.checkInvite(token).ok;
  }

  /** Revokes one invite of this party. False when the token is not this party's live invite. */
  revokeInvite(partyId: string, token: string): boolean {
    const r = this.db
      .update(invites)
      .set({ revokedAt: this.now() })
      .where(and(eq(invites.tokenHash, hashToken(token)), eq(invites.partyId, partyId), isNull(invites.revokedAt)))
      .run();
    return r.changes > 0;
  }

  /** Token hashes in use by a live connection (rooms call markActive), with a count per hash. */
  private active = new Map<string, number>();
  private revokeListeners = new Set<(partyId: string, hashes: string[]) => void>();

  /** A room tells the store a connection holds (on) or let go of (off) this token. */
  markActive(token: string, on: boolean): void {
    const h = hashToken(token);
    const n = (this.active.get(h) ?? 0) + (on ? 1 : -1);
    if (n > 0) this.active.set(h, n);
    else this.active.delete(h);
  }

  isActiveToken(token: string): boolean {
    return this.active.has(hashToken(token));
  }

  /** Called with the hashes of revoked tokens (rooms drop those connections). Returns an unsubscribe. */
  onRevoke(fn: (partyId: string, hashes: string[]) => void): () => void {
    this.revokeListeners.add(fn);
    return () => this.revokeListeners.delete(fn);
  }

  private revoked(partyId: string, hashes: string[]): void {
    if (!hashes.length) return;
    for (const fn of this.revokeListeners) {
      try {
        fn(partyId, hashes);
      } catch (e) {
        console.error("[store] revoke listener", e);
      }
    }
  }

  /**
   * Stores a member token. T-32a: with a device id, that device's older token
   * of this member is replaced (Continue on the same phone again and again
   * uses one slot). Past MAX_MEMBER_TOKENS the least recently used tokens are
   * evicted, never one a live connection holds and never the new one.
   */
  createMemberToken(partyId: string, memberId: string, token: string, o: MemberTokenOptions = {}): void {
    const at = this.now();
    const hash = hashToken(token);
    const gone: string[] = [];
    this.sqlite.transaction(() => {
      if (o.deviceId) {
        const old = this.sqlite
          .prepare("SELECT token_hash AS h FROM member_tokens WHERE party_id = ? AND member_id = ? AND device_id = ?")
          .all(partyId, memberId, o.deviceId) as { h: string }[];
        for (const r of old) gone.push(r.h);
        this.sqlite.prepare("DELETE FROM member_tokens WHERE party_id = ? AND member_id = ? AND device_id = ?").run(partyId, memberId, o.deviceId);
      }
      this.db
        .insert(memberTokens)
        .values({ tokenHash: hash, partyId, memberId, createdAt: at, deviceId: o.deviceId ?? null, label: o.label?.slice(0, 80) ?? null, lastUsedAt: at })
        .run();
      const rows = this.sqlite
        .prepare(
          `SELECT token_hash AS h FROM member_tokens WHERE party_id = ? AND member_id = ?
           ORDER BY COALESCE(last_used_at, created_at) ASC, created_at ASC, rowid ASC`,
        )
        .all(partyId, memberId) as { h: string }[];
      let extra = rows.length - MAX_MEMBER_TOKENS;
      for (const r of rows) {
        if (extra <= 0) break;
        if (r.h === hash || this.active.has(r.h)) continue;
        this.sqlite.prepare("DELETE FROM member_tokens WHERE token_hash = ?").run(r.h);
        gone.push(r.h);
        extra--;
      }
    })();
    this.revoked(partyId, gone.filter((h) => h !== hash));
  }

  memberTokenCount(partyId: string, memberId: string): number {
    return this.db.select({ h: memberTokens.tokenHash }).from(memberTokens).where(and(eq(memberTokens.partyId, partyId), eq(memberTokens.memberId, memberId))).all().length;
  }

  /** The member this token belongs to (and marks the token used). */
  memberForToken(partyId: string, token: string): string | undefined {
    if (!token) return undefined;
    const h = hashToken(token);
    const row = this.db
      .select({ memberId: memberTokens.memberId })
      .from(memberTokens)
      .where(and(eq(memberTokens.tokenHash, h), eq(memberTokens.partyId, partyId)))
      .get();
    if (row) this.sqlite.prepare("UPDATE member_tokens SET last_used_at = ? WHERE token_hash = ?").run(this.now(), h);
    return row?.memberId;
  }

  /** T-32a: a member's signed-in devices, most recently used first. */
  memberDevices(partyId: string, memberId: string): MemberDevice[] {
    const rows = this.sqlite
      .prepare(
        `SELECT token_hash AS h, device_id AS d, label, created_at AS c, last_used_at AS u FROM member_tokens
         WHERE party_id = ? AND member_id = ? ORDER BY COALESCE(last_used_at, created_at) DESC`,
      )
      .all(partyId, memberId) as { h: string; d: string | null; label: string | null; c: number; u: number | null }[];
    return rows.map((r) => ({ id: r.d ?? `t-${r.h.slice(0, 16)}`, deviceId: r.d, label: r.label, createdAt: r.c, lastUsedAt: r.u ?? r.c, active: this.active.has(r.h) }));
  }

  /** T-32a: revokes one device's token of this member (by MemberDevice id). True when one went. */
  revokeMemberDevice(partyId: string, memberId: string, id: string): boolean {
    const rows = this.sqlite
      .prepare("SELECT token_hash AS h, device_id AS d FROM member_tokens WHERE party_id = ? AND member_id = ?")
      .all(partyId, memberId) as { h: string; d: string | null }[];
    const hit = rows.filter((r) => (r.d !== null && r.d === id) || (r.d === null && id === `t-${r.h.slice(0, 16)}`)).map((r) => r.h);
    for (const h of hit) this.sqlite.prepare("DELETE FROM member_tokens WHERE token_hash = ?").run(h);
    this.revoked(partyId, hit);
    return hit.length > 0;
  }

  /**
   * T-32a claim: revokes this member's guest tokens (from a guest join, no
   * device id) and the token used as proof. The tokens of devices that
   * Continue issued stay. Returns how many went.
   */
  revokeGuestTokens(partyId: string, memberId: string, proof?: string): number {
    const rows = this.sqlite
      .prepare("SELECT token_hash AS h FROM member_tokens WHERE party_id = ? AND member_id = ? AND (device_id IS NULL OR token_hash = ?)")
      .all(partyId, memberId, proof ? hashToken(proof) : "") as { h: string }[];
    for (const r of rows) this.sqlite.prepare("DELETE FROM member_tokens WHERE token_hash = ?").run(r.h);
    // Connections that hold these tokens are dropped (the claiming tab
    // reconnects with its new device token); their /play tickets stop working.
    this.revoked(partyId, rows.map((r) => r.h));
    return rows.length;
  }

  /** A member's saved buddy record (JSON), if any. */
  loadBuddy(partyId: string, memberId: string): unknown {
    const row = this.db
      .select({ record: buddyMemory.record })
      .from(buddyMemory)
      .where(and(eq(buddyMemory.partyId, partyId), eq(buddyMemory.memberId, memberId)))
      .get();
    return row ? JSON.parse(row.record) : undefined;
  }

  saveBuddy(partyId: string, memberId: string, record: unknown): void {
    const json = JSON.stringify(record);
    const at = this.now();
    this.db
      .insert(buddyMemory)
      .values({ partyId, memberId, record: json, updatedAt: at })
      .onConflictDoUpdate({ target: [buddyMemory.partyId, buddyMemory.memberId], set: { record: json, updatedAt: at } })
      .run();
  }
}
