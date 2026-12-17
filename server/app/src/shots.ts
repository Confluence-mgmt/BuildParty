/**
 * Call-out screenshot keeping (T-32a, decision 0032a). T-21 stores one JPEG or
 * PNG per call-out under <data>/callouts/<partyId>/shots/; this file bounds
 * that disk use and keeps the links members-only:
 *
 * - quota per party (default 50 MB): before a new screenshot is saved, the
 *   oldest screenshots of resolved call-outs (fixed, dropped, failed) go first;
 *   when only open ones are left and the new one does not fit, it is refused.
 * - TTL (default 30 days after the call-out was resolved): `sweep()` deletes
 *   those files, and files no call-out refers to once they are that old.
 *   The party server sweeps at boot and every hour.
 * - upload budget per member (default 5 MB at once, 10 MB an hour): taken by
 *   the call-out route before the screenshot is kept.
 * - links: `signShotUrl` adds `exp` and `sig` (24 h) to a screenshot URL in the
 *   session message, so the Board's <img> loads it; the route also takes a
 *   member's token or ticket. Anyone else gets 403.
 */
import { existsSync, readdirSync, readFileSync, statSync, unlinkSync } from "node:fs";
import { basename, join } from "node:path";
import type { Store } from "./db.ts";

export const SHOT_QUOTA_BYTES = 50 * 1024 * 1024;
export const SHOT_TTL_MS = 30 * 24 * 3600_000;
export const SHOT_LINK_TTL_S = 24 * 3600;
export const SHOT_UPLOAD = { burstBytes: 5 * 1024 * 1024, perHourBytes: 10 * 1024 * 1024 };
/** Call-outs that are done. A failed one can still be retried, so its screenshot stays. */
const RESOLVED = new Set(["fixed", "dropped"]);
const SHOT_FILE = /^co_[A-Za-z0-9]{1,60}\.(jpg|png)$/;

export interface ShotKeeperOptions {
  store: Store;
  /** <data>/callouts: one folder per party. */
  root: string;
  quotaBytes?: number;
  ttlMs?: number;
  upload?: { burstBytes: number; perHourBytes: number };
  now?: () => number;
}

interface ShotFile {
  file: string;
  path: string;
  bytes: number;
  mtime: number;
}

export class ShotKeeper {
  readonly quotaBytes: number;
  readonly ttlMs: number;
  private readonly upload: { burstBytes: number; perHourBytes: number };
  private readonly now: () => number;
  private budgets = new Map<string, { bytes: number; at: number }>();

  constructor(private o: ShotKeeperOptions) {
    this.quotaBytes = o.quotaBytes ?? SHOT_QUOTA_BYTES;
    this.ttlMs = o.ttlMs ?? SHOT_TTL_MS;
    this.upload = o.upload ?? SHOT_UPLOAD;
    this.now = o.now ?? (() => Date.now());
    o.store.sqlite.exec(
      "CREATE TABLE IF NOT EXISTS callout_shots_resolved (party_id TEXT NOT NULL, file TEXT NOT NULL, resolved_at INTEGER NOT NULL, PRIMARY KEY (party_id, file))",
    );
  }

  private shotsDir(partyId: string): string {
    return join(this.o.root, partyId, "shots");
  }

  private files(partyId: string): ShotFile[] {
    const dir = this.shotsDir(partyId);
    if (!existsSync(dir)) return [];
    const out: ShotFile[] = [];
    for (const file of readdirSync(dir)) {
      if (!SHOT_FILE.test(file)) continue;
      try {
        const st = statSync(join(dir, file));
        if (st.isFile()) out.push({ file, path: join(dir, file), bytes: st.size, mtime: st.mtimeMs });
      } catch {
        /* gone meanwhile */
      }
    }
    return out;
  }

  /**
   * Screenshot file name -> its call-out's status, from the router's
   * callouts.json. Undefined when the file exists but cannot be read: then
   * the party is left alone (nothing evicted or swept), since every file
   * would look orphaned.
   */
  private statuses(partyId: string): Map<string, string> | undefined {
    const out = new Map<string, string>();
    const f = join(this.o.root, partyId, "callouts.json");
    if (!existsSync(f)) return out;
    try {
      const j = JSON.parse(readFileSync(f, "utf8")) as { recs?: { callout?: { id?: string; status?: string; screenshotUrl?: string }; shotPath?: string }[] };
      for (const r of j.recs ?? []) {
        const name = r.shotPath ? basename(r.shotPath) : r.callout?.screenshotUrl ? basename(new URL(r.callout.screenshotUrl, "http://x").pathname) : undefined;
        if (name) out.set(name, r.callout?.status ?? "open");
      }
    } catch {
      return undefined;
    }
    return out;
  }

  /** Records when each resolved call-out's screenshot was first seen resolved; returns file -> resolvedAt. */
  private resolvedAt(partyId: string, statuses: Map<string, string>): Map<string, number> {
    const t = this.now();
    const db = this.o.store.sqlite;
    const add = db.prepare("INSERT OR IGNORE INTO callout_shots_resolved (party_id, file, resolved_at) VALUES (?, ?, ?)");
    for (const [file, status] of statuses) if (RESOLVED.has(status)) add.run(partyId, file, t);
    const rows = db.prepare("SELECT file, resolved_at AS at FROM callout_shots_resolved WHERE party_id = ?").all(partyId) as { file: string; at: number }[];
    // A call-out reopened (status no longer resolved) is open again.
    return new Map(rows.filter((r) => !statuses.has(r.file) || RESOLVED.has(statuses.get(r.file)!)).map((r) => [r.file, r.at]));
  }

  private remove(partyId: string, f: ShotFile): number {
    try {
      unlinkSync(f.path);
    } catch {
      return 0;
    }
    this.o.store.sqlite.prepare("DELETE FROM callout_shots_resolved WHERE party_id = ? AND file = ?").run(partyId, f.file);
    return f.bytes;
  }

  /** Bytes the party's screenshots take now. */
  used(partyId: string): number {
    return this.files(partyId).reduce((n, f) => n + f.bytes, 0);
  }

  /**
   * Makes room for a new screenshot of `bytes`: evicts the oldest screenshots
   * of resolved call-outs until it fits. False (nothing more to evict) when it
   * still does not fit: the caller refuses the screenshot.
   */
  makeRoom(partyId: string, bytes: number): boolean {
    if (bytes > this.quotaBytes) return false;
    const files = this.files(partyId);
    let used = files.reduce((n, f) => n + f.bytes, 0);
    if (used + bytes <= this.quotaBytes) return true;
    const statuses = this.statuses(partyId);
    if (!statuses) return false;
    const resolved = this.resolvedAt(partyId, statuses);
    const victims = files.filter((f) => resolved.has(f.file)).sort((a, b) => resolved.get(a.file)! - resolved.get(b.file)! || a.mtime - b.mtime);
    // Evict nothing when even every resolved screenshot would not make room.
    if (used - victims.reduce((n, f) => n + f.bytes, 0) + bytes > this.quotaBytes) return false;
    for (const v of victims) {
      if (used + bytes <= this.quotaBytes) break;
      used -= this.remove(partyId, v);
    }
    return used + bytes <= this.quotaBytes;
  }

  /** Per-member upload budget (bytes); false when the member has sent too much lately. */
  takeUpload(partyId: string, memberId: string, bytes: number): boolean {
    const key = `${partyId}:${memberId}`;
    const t = this.now();
    if (this.budgets.size > 10_000) this.budgets.clear();
    const b = this.budgets.get(key) ?? { bytes: this.upload.burstBytes, at: t };
    b.bytes = Math.min(this.upload.burstBytes, b.bytes + ((t - b.at) / 3600_000) * this.upload.perHourBytes);
    b.at = t;
    this.budgets.set(key, b);
    if (b.bytes < bytes) return false;
    b.bytes -= bytes;
    return true;
  }

  /**
   * Deletes screenshots resolved more than ttlMs ago, and files no call-out
   * refers to once they are ttlMs old. Returns the files deleted.
   */
  sweep(): string[] {
    const gone: string[] = [];
    if (!existsSync(this.o.root)) return gone;
    const t = this.now();
    for (const partyId of readdirSync(this.o.root)) {
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(partyId)) continue;
      const statuses = this.statuses(partyId);
      if (!statuses) continue;
      const resolved = this.resolvedAt(partyId, statuses);
      for (const f of this.files(partyId)) {
        const at = resolved.get(f.file);
        const old = at !== undefined ? at + this.ttlMs <= t : !statuses.has(f.file) && f.mtime + this.ttlMs <= t;
        if (old && this.remove(partyId, f)) gone.push(`${partyId}/${f.file}`);
      }
    }
    return gone;
  }
}

/** The path part a screenshot link is signed for. */
export const shotPath = (partyId: string, file: string) => `/callout-shots/${partyId}/${file}`;

/** Signed links end on a 12-hour boundary, so the same link comes back for hours (no churn, browser cache works). */
export const SHOT_LINK_ROUND_S = 12 * 3600;

/** A screenshot URL (absolute or not) with an exp/sig (24-36 h left); other URLs unchanged. */
export function signShotUrl(store: Store, url: string, ttlSeconds = SHOT_LINK_TTL_S): string {
  let u: URL;
  try {
    u = new URL(url, "http://placeholder.invalid");
  } catch {
    return url;
  }
  const m = /^\/callout-shots\/([^/]+)\/([^/]+)$/.exec(u.pathname);
  if (!m) return url;
  const path = shotPath(decodeURIComponent(m[1]!), decodeURIComponent(m[2]!));
  const signed = `${u.pathname}?${store.tickets.signPath(path, ttlSeconds, SHOT_LINK_ROUND_S)}`;
  return /^[a-z]+:\/\//i.test(url) ? `${u.origin}${signed}` : signed;
}

/** T-32a: the path a style-frame link is signed for (the Board keeps it, so it does not expire). */
export const styleFramePath = (slug: string, file: string) => `/game-files/${slug}/.buildparty/style-frames/${file}`;
