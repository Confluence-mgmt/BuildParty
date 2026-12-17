// Safety state in the party server's SQLite file (T-31): content levels,
// reports, moderation states, publishing bans and the append-only audit log.
// The audit log refuses UPDATE and DELETE (triggers) and chains each row to
// the one before by SHA-256, so a gap or an edit made outside SQLite shows.
import { createHash } from "node:crypto";
import type Database from "better-sqlite3";
import { DEFAULT_LEVEL, parseLevel, type ContentLevel } from "./levels.ts";

export const SAFETY_DDL = `
CREATE TABLE IF NOT EXISTS safety_levels (
  scope TEXT NOT NULL CHECK (scope IN ('party','game','viewer')),
  id TEXT NOT NULL,
  level TEXT NOT NULL CHECK (level IN ('everyone','teen','mature')),
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (scope, id)
);
CREATE TABLE IF NOT EXISTS safety_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  game_id TEXT NOT NULL,
  reporter_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  text TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved')),
  resolution TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS safety_reports_one_open ON safety_reports (game_id, reporter_id) WHERE status = 'open';
CREATE INDEX IF NOT EXISTS safety_reports_by_reporter ON safety_reports (reporter_id, created_at);
CREATE TABLE IF NOT EXISTS safety_games (
  game_id TEXT PRIMARY KEY,
  state TEXT NOT NULL CHECK (state IN ('visible','hidden','unpublished')),
  auto INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS safety_bans (
  account_id TEXT PRIMARY KEY,
  note TEXT NOT NULL,
  by TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS safety_audit (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  target_kind TEXT NOT NULL,
  target_id TEXT NOT NULL,
  note TEXT NOT NULL,
  prev_hash TEXT NOT NULL,
  hash TEXT NOT NULL
);
CREATE TRIGGER IF NOT EXISTS safety_audit_no_update BEFORE UPDATE ON safety_audit
BEGIN SELECT RAISE(ABORT, 'safety_audit is append-only'); END;
CREATE TRIGGER IF NOT EXISTS safety_audit_no_delete BEFORE DELETE ON safety_audit
BEGIN SELECT RAISE(ABORT, 'safety_audit is append-only'); END;
`;

export const REPORT_REASONS = ["sexual", "minors", "hate", "harassment", "real_person", "extremism", "copyright", "wrong_level", "other"] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

export const REPORT_REASON_LABEL: Record<ReportReason, string> = {
  sexual: "Sexual content",
  minors: "Harm to children",
  hate: "Hate",
  harassment: "Bullying or harassment",
  real_person: "Targets a real person",
  extremism: "Extremist content",
  copyright: "Copies someone else's game or brand",
  wrong_level: "Wrong content level",
  other: "Something else",
};

export type GameState = "visible" | "hidden" | "unpublished";
export type AdminAction = "hide" | "restore" | "unpublish" | "ban" | "unban";

export interface Report {
  id: number;
  gameId: string;
  reporterId: string;
  reason: ReportReason;
  text: string;
  createdAt: number;
  status: "open" | "resolved";
  resolution: string | null;
}

export interface AuditEntry {
  seq: number;
  at: number;
  actor: string;
  action: string;
  targetKind: "game" | "account";
  targetId: string;
  note: string;
  prevHash: string;
  hash: string;
}

const GENESIS = "0".repeat(64);

export function auditHash(prev: string, e: Omit<AuditEntry, "seq" | "prevHash" | "hash">): string {
  return createHash("sha256").update(JSON.stringify([prev, e.at, e.actor, e.action, e.targetKind, e.targetId, e.note])).digest("hex");
}

export class SafetyStore {
  constructor(
    readonly sqlite: Database.Database,
    readonly now: () => number = () => Date.now(),
  ) {
    sqlite.exec(SAFETY_DDL);
  }

  // ------------------------------------------------------------- levels

  level(scope: "party" | "game" | "viewer", id: string): ContentLevel | undefined {
    const r = this.sqlite.prepare("SELECT level FROM safety_levels WHERE scope = ? AND id = ?").get(scope, id) as { level: string } | undefined;
    return r ? parseLevel(r.level) : undefined;
  }

  setLevel(scope: "party" | "game" | "viewer", id: string, level: ContentLevel): void {
    this.sqlite
      .prepare("INSERT INTO safety_levels (scope, id, level, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT (scope, id) DO UPDATE SET level = excluded.level, updated_at = excluded.updated_at")
      .run(scope, id, level, this.now());
  }

  partyLevel(partyId: string): ContentLevel {
    return this.level("party", partyId) ?? DEFAULT_LEVEL;
  }

  /** The game's own level, else its party's, else everyone. */
  gameLevel(gameId: string, partyId?: string): ContentLevel {
    return this.level("game", gameId) ?? (partyId ? this.level("party", partyId) : undefined) ?? DEFAULT_LEVEL;
  }

  viewerLevel(accountId: string | undefined): ContentLevel {
    return (accountId && this.level("viewer", accountId)) || DEFAULT_LEVEL;
  }

  // ------------------------------------------------------------ reports

  /** Reports this account filed since `since` (rate limit). */
  reportsSince(reporterId: string, since: number): number {
    return (this.sqlite.prepare("SELECT COUNT(*) AS n FROM safety_reports WHERE reporter_id = ? AND created_at >= ?").get(reporterId, since) as { n: number }).n;
  }

  /** "added", or "already" when this account has an open report on the game. */
  addReport(gameId: string, reporterId: string, reason: ReportReason, text: string): "added" | "already" {
    const r = this.sqlite
      .prepare("INSERT INTO safety_reports (game_id, reporter_id, reason, text, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING")
      .run(gameId, reporterId, reason, text, this.now());
    return r.changes === 1 ? "added" : "already";
  }

  /** Distinct accounts with an open report on the game. */
  openReporters(gameId: string): number {
    return (this.sqlite.prepare("SELECT COUNT(DISTINCT reporter_id) AS n FROM safety_reports WHERE game_id = ? AND status = 'open'").get(gameId) as { n: number }).n;
  }

  /**
   * Open reporters that count toward auto-hide: an account whose earlier
   * report on this game an admin answered with "restore" no longer counts
   * (its new reports still reach the queue), so the same people can't hide a
   * game again and again.
   */
  autoHideReporters(gameId: string): number {
    return (
      this.sqlite
        .prepare(
          `SELECT COUNT(DISTINCT reporter_id) AS n FROM safety_reports WHERE game_id = ? AND status = 'open'
           AND reporter_id NOT IN (SELECT reporter_id FROM safety_reports WHERE game_id = ? AND status = 'resolved' AND resolution = 'restored')`,
        )
        .get(gameId, gameId) as { n: number }
    ).n;
  }

  reports(gameId: string, status?: "open" | "resolved"): Report[] {
    const rows = this.sqlite
      .prepare(`SELECT * FROM safety_reports WHERE game_id = ? ${status ? "AND status = ?" : ""} ORDER BY id DESC`)
      .all(...(status ? [gameId, status] : [gameId])) as Record<string, unknown>[];
    return rows.map(rowToReport);
  }

  resolveReports(gameId: string, resolution: string): number {
    return this.sqlite.prepare("UPDATE safety_reports SET status = 'resolved', resolution = ? WHERE game_id = ? AND status = 'open'").run(resolution, gameId).changes;
  }

  /** Games with open reports, or hidden: the admin queue. */
  queueGameIds(): string[] {
    const rows = this.sqlite
      .prepare(
        `SELECT game_id, MAX(at) AS at FROM (
           SELECT game_id, created_at AS at FROM safety_reports WHERE status = 'open'
           UNION ALL SELECT game_id, updated_at AS at FROM safety_games WHERE state = 'hidden'
         ) GROUP BY game_id ORDER BY at DESC LIMIT 200`,
      )
      .all() as { game_id: string }[];
    return rows.map((r) => r.game_id);
  }

  // -------------------------------------------------------- game states

  gameState(gameId: string): { state: GameState; auto: boolean } {
    const r = this.sqlite.prepare("SELECT state, auto FROM safety_games WHERE game_id = ?").get(gameId) as { state: GameState; auto: number } | undefined;
    return r ? { state: r.state, auto: r.auto === 1 } : { state: "visible", auto: false };
  }

  /** Visible to hidden in one statement; true only for the caller that changed it (no double auto-hide). */
  hideIfVisible(gameId: string, auto: boolean): boolean {
    return (
      this.sqlite
        .prepare(
          "INSERT INTO safety_games (game_id, state, auto, updated_at) VALUES (?, 'hidden', ?, ?) ON CONFLICT (game_id) DO UPDATE SET state = 'hidden', auto = excluded.auto, updated_at = excluded.updated_at WHERE safety_games.state = 'visible'",
        )
        .run(gameId, auto ? 1 : 0, this.now()).changes === 1
    );
  }

  setGameState(gameId: string, state: GameState, auto = false): void {
    this.sqlite
      .prepare("INSERT INTO safety_games (game_id, state, auto, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT (game_id) DO UPDATE SET state = excluded.state, auto = excluded.auto, updated_at = excluded.updated_at")
      .run(gameId, state, auto ? 1 : 0, this.now());
  }

  // --------------------------------------------------------------- bans

  isBanned(accountId: string): boolean {
    return !!this.sqlite.prepare("SELECT 1 FROM safety_bans WHERE account_id = ?").get(accountId);
  }

  ban(accountId: string, note: string, by: string): boolean {
    return this.sqlite.prepare("INSERT INTO safety_bans (account_id, note, by, created_at) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING").run(accountId, note, by, this.now()).changes === 1;
  }

  unban(accountId: string): boolean {
    return this.sqlite.prepare("DELETE FROM safety_bans WHERE account_id = ?").run(accountId).changes === 1;
  }

  bans(): { accountId: string; note: string; by: string; createdAt: number }[] {
    return (this.sqlite.prepare("SELECT * FROM safety_bans ORDER BY created_at DESC").all() as Record<string, unknown>[]).map((r) => ({
      accountId: String(r.account_id),
      note: String(r.note),
      by: String(r.by),
      createdAt: Number(r.created_at),
    }));
  }

  // -------------------------------------------------------------- audit

  audit(e: { actor: string; action: string; targetKind: "game" | "account"; targetId: string; note?: string }): AuditEntry {
    const write = this.sqlite.transaction(() => {
      const last = this.sqlite.prepare("SELECT hash FROM safety_audit ORDER BY seq DESC LIMIT 1").get() as { hash: string } | undefined;
      const prevHash = last?.hash ?? GENESIS;
      const row = { at: this.now(), actor: e.actor, action: e.action, targetKind: e.targetKind, targetId: e.targetId, note: e.note ?? "" };
      const hash = auditHash(prevHash, row);
      const r = this.sqlite
        .prepare("INSERT INTO safety_audit (at, actor, action, target_kind, target_id, note, prev_hash, hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
        .run(row.at, row.actor, row.action, row.targetKind, row.targetId, row.note, prevHash, hash);
      return { seq: Number(r.lastInsertRowid), ...row, prevHash, hash };
    });
    return write.immediate();
  }

  auditLog(limit = 200, targetId?: string): AuditEntry[] {
    const rows = this.sqlite
      .prepare(`SELECT * FROM safety_audit ${targetId ? "WHERE target_id = ?" : ""} ORDER BY seq DESC LIMIT ?`)
      .all(...(targetId ? [targetId, limit] : [limit])) as Record<string, unknown>[];
    return rows.map((r) => ({
      seq: Number(r.seq),
      at: Number(r.at),
      actor: String(r.actor),
      action: String(r.action),
      targetKind: r.target_kind as "game" | "account",
      targetId: String(r.target_id),
      note: String(r.note),
      prevHash: String(r.prev_hash),
      hash: String(r.hash),
    }));
  }

  /** True when every row chains to the one before (no edits or gaps). */
  verifyAudit(): boolean {
    let prev = GENESIS;
    for (const e of this.auditLog(Number.MAX_SAFE_INTEGER).reverse()) {
      if (e.prevHash !== prev || auditHash(prev, e) !== e.hash) return false;
      prev = e.hash;
    }
    return true;
  }
}

function rowToReport(r: Record<string, unknown>): Report {
  return {
    id: Number(r.id),
    gameId: String(r.game_id),
    reporterId: String(r.reporter_id),
    reason: r.reason as ReportReason,
    text: String(r.text),
    createdAt: Number(r.created_at),
    status: r.status as "open" | "resolved",
    resolution: (r.resolution as string | null) ?? null,
  };
}
