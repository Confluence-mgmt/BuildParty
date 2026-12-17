/**
 * Account storage (T-27): Drizzle tables on the party server's SQLite file
 * (same database as server/app, decision 0009). Plain text and integer columns
 * so the schema moves to Postgres as a config change.
 *
 * - accounts: one row per person. `is_admin` is written only by `syncAdmins`
 *   from config (ADMIN_ACCOUNT_IDS), never from a request.
 * - passkeys: WebAuthn credentials, several per account (one per device).
 * - sessions: cookie sessions; only the SHA-256 of the cookie value is stored.
 * - account_members: which party member records belong to which account
 *   (guest claim). One account per member record: the primary key makes a
 *   claim race end with exactly one winner.
 * - oauth_identities: provider accounts (Discord) linked to an account.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { and, asc, desc, eq, inArray, lt, notInArray } from "drizzle-orm";
import { integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const accounts = sqliteTable("accounts", {
  id: text("id").primaryKey(),
  displayName: text("display_name").notNull(),
  avatar: text("avatar").notNull(),
  createdAt: integer("created_at").notNull(),
  isAdmin: integer("is_admin", { mode: "boolean" }).notNull().default(false),
});

export const passkeys = sqliteTable("passkeys", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull(),
  publicKey: text("public_key").notNull(),
  counter: integer("counter").notNull(),
  transports: text("transports").notNull(),
  deviceName: text("device_name").notNull(),
  createdAt: integer("created_at").notNull(),
  lastUsedAt: integer("last_used_at"),
});

export const sessions = sqliteTable("sessions", {
  idHash: text("id_hash").primaryKey(),
  accountId: text("account_id").notNull(),
  csrf: text("csrf").notNull(),
  createdAt: integer("created_at").notNull(),
  expiresAt: integer("expires_at").notNull(),
});

export const accountMembers = sqliteTable(
  "account_members",
  {
    partyId: text("party_id").notNull(),
    memberId: text("member_id").notNull(),
    accountId: text("account_id").notNull(),
    role: text("role", { enum: ["host", "member"] }).notNull(),
    linkedAt: integer("linked_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.partyId, t.memberId] })],
);

export const oauthIdentities = sqliteTable(
  "oauth_identities",
  {
    provider: text("provider").notNull(),
    providerUserId: text("provider_user_id").notNull(),
    accountId: text("account_id").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.provider, t.providerUserId] })],
);

/** Kept in step with the Drizzle tables above (a test round-trips every table). */
export const AUTH_DDL = `
CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  avatar TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  is_admin INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS passkeys (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  public_key TEXT NOT NULL,
  counter INTEGER NOT NULL,
  transports TEXT NOT NULL,
  device_name TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER
);
CREATE INDEX IF NOT EXISTS passkeys_account ON passkeys (account_id);
CREATE TABLE IF NOT EXISTS sessions (
  id_hash TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  csrf TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_account ON sessions (account_id);
CREATE TABLE IF NOT EXISTS account_members (
  party_id TEXT NOT NULL,
  member_id TEXT NOT NULL,
  account_id TEXT NOT NULL,
  role TEXT NOT NULL,
  linked_at INTEGER NOT NULL,
  PRIMARY KEY (party_id, member_id)
);
CREATE INDEX IF NOT EXISTS account_members_account ON account_members (account_id);
CREATE TABLE IF NOT EXISTS oauth_identities (
  provider TEXT NOT NULL,
  provider_user_id TEXT NOT NULL,
  account_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (provider, provider_user_id)
);
`;

export type Account = typeof accounts.$inferSelect;
export type Passkey = typeof passkeys.$inferSelect;
export type AccountMember = typeof accountMembers.$inferSelect;

export function sha256(s: string): string {
  return createHash("sha256").update(s).digest("hex");
}

/** 32 random bytes, base64url. */
export function newSecret(): string {
  return randomBytes(32).toString("base64url");
}

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
/** Account ids: `a_` plus 16 random base62 characters (server-made, never from a request). */
export function newAccountId(): string {
  const bytes = randomBytes(16);
  let s = "a_";
  for (const b of bytes) s += ALPHABET[b % ALPHABET.length];
  return s;
}

export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export type LinkResult = "linked" | "already" | "taken";

export class AuthStore {
  readonly db: BetterSQLite3Database;

  constructor(
    readonly sqlite: Database.Database,
    private now: () => number = () => Date.now(),
  ) {
    sqlite.exec(AUTH_DDL);
    this.db = drizzle(sqlite);
  }

  /** isAdmin comes only from here: true exactly for the configured ids. */
  syncAdmins(adminIds: readonly string[]): void {
    this.sqlite.transaction(() => {
      if (adminIds.length) {
        this.db.update(accounts).set({ isAdmin: true }).where(inArray(accounts.id, [...adminIds])).run();
        this.db.update(accounts).set({ isAdmin: false }).where(notInArray(accounts.id, [...adminIds])).run();
      } else {
        this.db.update(accounts).set({ isAdmin: false }).run();
      }
    })();
  }

  createAccount(a: { id: string; displayName: string; avatar: string; isAdmin: boolean }): Account {
    const row = { ...a, createdAt: this.now() };
    this.db.insert(accounts).values(row).run();
    return row;
  }

  account(id: string): Account | undefined {
    return this.db.select().from(accounts).where(eq(accounts.id, id)).get();
  }

  accountCount(): number {
    return this.db.select({ id: accounts.id }).from(accounts).all().length;
  }

  setDisplayName(id: string, displayName: string): void {
    this.db.update(accounts).set({ displayName }).where(eq(accounts.id, id)).run();
  }

  // ------------------------------------------------------------------ passkeys

  addPasskey(p: Omit<Passkey, "createdAt" | "lastUsedAt">): void {
    this.db.insert(passkeys).values({ ...p, createdAt: this.now(), lastUsedAt: null }).run();
  }

  passkey(id: string): Passkey | undefined {
    return this.db.select().from(passkeys).where(eq(passkeys.id, id)).get();
  }

  passkeysOf(accountId: string): Passkey[] {
    return this.db.select().from(passkeys).where(eq(passkeys.accountId, accountId)).orderBy(asc(passkeys.createdAt)).all();
  }

  usePasskey(id: string, counter: number): void {
    this.db.update(passkeys).set({ counter, lastUsedAt: this.now() }).where(eq(passkeys.id, id)).run();
  }

  // ------------------------------------------------------------------ sessions

  /** A brand-new session (fresh random id). Returns the cookie value and CSRF token. */
  createSession(accountId: string, ttlMs: number): { token: string; csrf: string; expiresAt: number } {
    const token = newSecret();
    const csrf = newSecret();
    const createdAt = this.now();
    const expiresAt = createdAt + ttlMs;
    this.sqlite.transaction(() => {
      this.db.delete(sessions).where(lt(sessions.expiresAt, createdAt)).run();
      this.db.insert(sessions).values({ idHash: sha256(token), accountId, csrf, createdAt, expiresAt }).run();
    })();
    return { token, csrf, expiresAt };
  }

  session(token: string): { accountId: string; csrf: string; expiresAt: number } | undefined {
    if (!token) return undefined;
    const row = this.db.select().from(sessions).where(eq(sessions.idHash, sha256(token))).get();
    if (!row || row.expiresAt <= this.now()) return undefined;
    return { accountId: row.accountId, csrf: row.csrf, expiresAt: row.expiresAt };
  }

  deleteSession(token: string): void {
    this.db.delete(sessions).where(eq(sessions.idHash, sha256(token))).run();
  }

  // --------------------------------------------------------------- guest claim

  /**
   * Links one member record to an account. A single INSERT ... ON CONFLICT DO
   * NOTHING, so of two claims racing for the same record exactly one inserts.
   */
  linkMember(accountId: string, partyId: string, memberId: string, role: "host" | "member"): LinkResult {
    const r = this.db.insert(accountMembers).values({ partyId, memberId, accountId, role, linkedAt: this.now() }).onConflictDoNothing().run();
    if (r.changes > 0) return "linked";
    const owner = this.ownerOf(partyId, memberId);
    return owner === accountId ? "already" : "taken";
  }

  ownerOf(partyId: string, memberId: string): string | undefined {
    return this.db
      .select({ a: accountMembers.accountId })
      .from(accountMembers)
      .where(and(eq(accountMembers.partyId, partyId), eq(accountMembers.memberId, memberId)))
      .get()?.a;
  }

  membersOf(accountId: string): AccountMember[] {
    return this.db.select().from(accountMembers).where(eq(accountMembers.accountId, accountId)).orderBy(desc(accountMembers.linkedAt)).all();
  }

  /** Accounts that hold the host seat of a party (T-29: game owners). */
  hostAccountsOf(partyId: string): string[] {
    return this.db
      .select({ a: accountMembers.accountId })
      .from(accountMembers)
      .where(and(eq(accountMembers.partyId, partyId), eq(accountMembers.role, "host")))
      .all()
      .map((r) => r.a);
  }

  // ------------------------------------------------------------------- oauth

  identity(provider: string, providerUserId: string): string | undefined {
    return this.db
      .select({ a: oauthIdentities.accountId })
      .from(oauthIdentities)
      .where(and(eq(oauthIdentities.provider, provider), eq(oauthIdentities.providerUserId, providerUserId)))
      .get()?.a;
  }

  linkIdentity(provider: string, providerUserId: string, accountId: string): LinkResult {
    const r = this.db.insert(oauthIdentities).values({ provider, providerUserId, accountId, createdAt: this.now() }).onConflictDoNothing().run();
    if (r.changes > 0) return "linked";
    return this.identity(provider, providerUserId) === accountId ? "already" : "taken";
  }

  identitiesOf(accountId: string): { provider: string }[] {
    return this.db.select({ provider: oauthIdentities.provider }).from(oauthIdentities).where(eq(oauthIdentities.accountId, accountId)).all();
  }
}
