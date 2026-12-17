/**
 * WorldStore (T-24): every party's game worlds, saved and kept.
 *
 * Layout under `dataDir` (the data volume):
 *   worlds.db                          SQLite index (tables in db.ts)
 *   worlds/<worldId>/saves/<id>.json   kept saves (last `keep`, default 10)
 *   worlds/<worldId>/live/out-<gen>/   the running game server writes saves here
 *                                      (gen = launch generation; a host restore
 *                                      bumps it and older dirs are dropped)
 *   worlds/<worldId>/live/load/        candidates for the next start (00.json = newest)
 *   worlds/<worldId>/thumb.png         last screenshot, if a client sent one
 *
 * The game server (games/_shared/persist/world_saver.gd) decides when to save
 * (autosave while players are in, last player leaving, stop); the store takes
 * those files in (`ingest`), drops a save whose state equals the latest one,
 * keeps the last `keep`, and lays out the candidates for the next start
 * (`prepareLaunch`). The game tries them newest first, migrating old state
 * shapes, and reports which one it loaded (`loaded.json`): an older one means
 * the newest could not load, which becomes the world's notice.
 */
import { randomBytes } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { and, asc, desc, eq } from "drizzle-orm";
import { openDb, saves, worlds, type Db } from "./db.ts";
import { parseSave, type SaveReason } from "./save.ts";
import { WorldSession, type WorldSessionOptions } from "./session.ts";

export const DEFAULT_KEEP = 10;
export const DEFAULT_AUTOSAVE_SECONDS = 30;
export const MAX_THUMBNAIL_BYTES = 512 * 1024;
/** A save bigger than this is rejected, not read (a runaway get_state()). */
export const MAX_SAVE_BYTES = 4 * 1024 * 1024;
const SLUG = /^[a-z0-9][a-z0-9._-]{0,79}$/;
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export type WorldRow = typeof worlds.$inferSelect;
export type SaveRow = typeof saves.$inferSelect;

export interface LoadReport {
  ok: boolean;
  /** The candidate file name that loaded ("01.json"), "" when none did. */
  file: string;
  /** The save id behind that file, when the store launched it. */
  saveId?: string;
  migrated_from: number;
  game_version: string;
  saved_at: number;
  skipped: { file: string; error: string }[];
  notice: string;
}

export interface WorldSummary {
  worldId: string;
  gameSlug: string;
  lastPlayedAt: number;
  saves: number;
  latest: { saveId: string; savedAt: number; gameVersion: string; reason: string } | null;
  notice: string;
  hasThumbnail: boolean;
}

export interface IngestResult {
  added: SaveRow[];
  /** Files that were not valid saves (moved to live/rejected/). */
  rejected: { file: string; error: string }[];
  /** Saves dropped because they came from a launch older than the last restore. */
  discarded?: number;
  /** The game's load report, when a new one arrived. */
  loaded?: LoadReport;
}

export interface LaunchSpec {
  /** Godot user args to append after `--` (with the game server's own flags). */
  args: string[];
  outDir: string;
  loadDir: string;
  /** Candidate file name -> save id, newest first. */
  candidates: { file: string; saveId: string }[];
}

export class NotHostError extends Error {
  constructor() {
    super("only the host can restore a save");
  }
}

export class WorldStore {
  readonly dataDir: string;
  readonly keep: number;
  private db: Db;
  private close_: () => void;
  private now: () => number;
  /** worldId -> candidates of its last launch (to map loaded.json back to a save). */
  private launched = new Map<string, LaunchSpec["candidates"]>();

  constructor(opts: { dataDir: string; keep?: number; now?: () => number; dbPath?: string }) {
    this.dataDir = opts.dataDir;
    this.keep = Math.max(1, opts.keep ?? DEFAULT_KEEP);
    this.now = opts.now ?? (() => Date.now());
    const { db, sqlite } = openDb(opts.dbPath ?? join(opts.dataDir, "worlds.db"));
    this.db = db;
    this.close_ = () => sqlite.close();
  }

  close(): void {
    this.close_();
  }

  /** The world for a party's game, created on first use. */
  world(partyId: string, gameSlug: string): WorldRow {
    if (!SLUG.test(gameSlug)) throw new Error(`bad game slug: ${gameSlug}`);
    if (!partyId || partyId.length > 128) throw new Error("bad party id");
    const found = this.db.select().from(worlds).where(and(eq(worlds.partyId, partyId), eq(worlds.gameSlug, gameSlug))).get();
    if (found) return found;
    const t = this.now();
    const row: WorldRow = {
      id: `w_${randomBytes(8).toString("hex")}`,
      partyId,
      gameSlug,
      createdAt: t,
      lastPlayedAt: t,
      nextSeq: 1,
      lastNotice: "",
      hasThumbnail: 0,
      gen: 0,
    };
    this.db.insert(worlds).values(row).run();
    return row;
  }

  getWorld(worldId: string): WorldRow | undefined {
    return this.db.select().from(worlds).where(eq(worlds.id, worldId)).get();
  }

  /** A party's worlds, last played first ("Continue a world"). */
  listWorlds(partyId: string): WorldSummary[] {
    const rows = this.db.select().from(worlds).where(eq(worlds.partyId, partyId)).orderBy(desc(worlds.lastPlayedAt)).all();
    return rows.map((w) => {
      const all = this.saves(w.id);
      const l = all[0];
      return {
        worldId: w.id,
        gameSlug: w.gameSlug,
        lastPlayedAt: w.lastPlayedAt,
        saves: all.length,
        latest: l ? { saveId: l.id, savedAt: l.savedAt, gameVersion: l.gameVersion, reason: l.reason } : null,
        notice: w.lastNotice,
        hasThumbnail: w.hasThumbnail === 1,
      };
    });
  }

  /** Kept saves, newest first. */
  saves(worldId: string): SaveRow[] {
    return this.db.select().from(saves).where(eq(saves.worldId, worldId)).orderBy(desc(saves.seq)).all();
  }

  getSave(saveId: string): SaveRow | undefined {
    return this.db.select().from(saves).where(eq(saves.id, saveId)).get();
  }

  readSave(saveId: string): string {
    const s = this.getSave(saveId);
    if (!s) throw new Error(`no save ${saveId}`);
    return readFileSync(this.savePath(s.worldId, s.id), "utf8");
  }

  /** Adds a save from text (the game's file, or a seed). Returns the row, or undefined when its state equals the latest save's. */
  addSave(worldId: string, text: string, extra: { restoredFrom?: string; reason?: SaveReason } = {}): SaveRow | undefined {
    const w = this.mustWorld(worldId);
    const parsed = parseSave(text);
    if (!parsed.ok) throw new Error(parsed.error);
    const latest = this.saves(worldId)[0];
    const t = this.now();
    if (!extra.restoredFrom && latest && latest.stateHash === parsed.stateHash) {
      this.touch(worldId);
      return undefined;
    }
    const row: SaveRow = {
      id: `s_${randomBytes(8).toString("hex")}`,
      worldId,
      seq: w.nextSeq,
      savedAt: Math.round(parsed.envelope.saved_at * 1000),
      storedAt: t,
      gameVersion: parsed.envelope.game_version,
      stateVersion: parsed.envelope.state_version,
      reason: extra.reason ?? parsed.envelope.reason,
      restoredFrom: extra.restoredFrom ?? null,
      bytes: Buffer.byteLength(text),
      stateHash: parsed.stateHash,
    };
    mkdirSync(join(this.worldDir(worldId), "saves"), { recursive: true });
    writeFileSync(this.savePath(worldId, row.id), text);
    this.db.insert(saves).values(row).run();
    this.db.update(worlds).set({ nextSeq: w.nextSeq + 1, lastPlayedAt: t }).where(eq(worlds.id, worldId)).run();
    this.prune(worldId);
    return row;
  }

  /**
   * Takes in what the running game wrote to live/out/: every save-*.json
   * (oldest first) and loaded.json. Safe to call any time; the game writes
   * through a .tmp file and a rename, so a file is never half written.
   */
  ingest(worldId: string, outDir?: string): IngestResult {
    this.mustWorld(worldId);
    const current = this.outDir(worldId);
    const out = outDir ?? current;
    const result: IngestResult = { added: [], rejected: [] };
    if (!existsSync(out)) return result;
    if (out !== current) {
      // A launch from before the last restore: what it still writes is dropped.
      // Only the files go: the old server may still write (and read its stop request) here.
      const stale = readdirSync(out).filter((n) => /^save-\d+-\d+\.json$/.test(n) || n === "loaded.json");
      for (const n of stale) rmSync(join(out, n), { force: true });
      result.discarded = stale.filter((n) => n !== "loaded.json").length;
      return result;
    }
    const names = readdirSync(out)
      .filter((n) => /^save-\d+-\d+\.json$/.test(n))
      .sort((a, b) => {
        const [, ta, na] = a.match(/^save-(\d+)-(\d+)/)!.map(Number);
        const [, tb, nb] = b.match(/^save-(\d+)-(\d+)/)!.map(Number);
        return ta - tb || na - nb;
      });
    for (const name of names) {
      const path = join(out, name);
      const big = statSync(path).size > MAX_SAVE_BYTES;
      const text = big ? "" : readFileSync(path, "utf8");
      const parsed: ReturnType<typeof parseSave> = big ? { ok: false, error: `bigger than ${MAX_SAVE_BYTES} bytes` } : parseSave(text);
      if (!parsed.ok) {
        mkdirSync(join(this.liveDir(worldId), "rejected"), { recursive: true });
        renameSync(path, join(this.liveDir(worldId), "rejected", name));
        result.rejected.push({ file: name, error: parsed.error });
        continue;
      }
      const row = this.addSave(worldId, text);
      if (row) result.added.push(row);
      rmSync(path, { force: true });
    }
    const loadedPath = join(out, "loaded.json");
    if (existsSync(loadedPath)) {
      try {
        const report = JSON.parse(readFileSync(loadedPath, "utf8")) as LoadReport;
        const cand = this.launched.get(worldId)?.find((c) => c.file === report.file);
        if (cand) report.saveId = cand.saveId;
        this.db.update(worlds).set({ lastNotice: String(report.notice ?? "") }).where(eq(worlds.id, worldId)).run();
        result.loaded = report;
      } catch {
        // A broken report is not worth failing the save path for.
      }
      rmSync(loadedPath, { force: true });
    }
    return result;
  }

  /**
   * Lays out live/load/ with the kept saves, newest first (00.json, 01.json,
   * ...), clears live/out/ of stale requests, and returns the Godot args.
   * The game loads the first candidate that works (migrating old state
   * shapes); a newer save it cannot read falls back to an older one with a
   * notice.
   */
  prepareLaunch(worldId: string, opts: { gameVersion?: string; autosaveSeconds?: number } = {}): LaunchSpec {
    this.mustWorld(worldId);
    const loadDir = join(this.liveDir(worldId), "load");
    const outDir = this.outDir(worldId);
    rmSync(loadDir, { recursive: true, force: true });
    mkdirSync(loadDir, { recursive: true });
    mkdirSync(outDir, { recursive: true });
    // Stale requests, half-written files from a killed run, and the out dirs of
    // launches before the last restore.
    for (const n of readdirSync(outDir)) if (n === "request" || n.endsWith(".tmp")) rmSync(join(outDir, n), { force: true });
    for (const n of readdirSync(this.liveDir(worldId))) {
      if (/^out-\d+$/.test(n) && join(this.liveDir(worldId), n) !== outDir) rmSync(join(this.liveDir(worldId), n), { recursive: true, force: true });
    }
    const candidates = this.saves(worldId).map((s, i) => {
      const file = `${String(i).padStart(2, "0")}.json`;
      copyFileSync(this.savePath(worldId, s.id), join(loadDir, file));
      return { file, saveId: s.id };
    });
    this.launched.set(worldId, candidates);
    this.touch(worldId);
    const autosave = opts.autosaveSeconds ?? DEFAULT_AUTOSAVE_SECONDS;
    const args = [`--world-out=${outDir}`, `--world-load=${loadDir}`, `--autosave=${autosave}`];
    if (opts.gameVersion) args.push(`--game-version=${opts.gameVersion}`);
    return { args, outDir, loadDir, candidates };
  }

  /**
   * Host only: make an older save the latest again (a new save that copies
   * it, so history is kept). Bumps the launch generation, so a game server
   * that is still running can't bury it with its own saves: restart it with
   * a new session (old session's `stop`, then `store.session(...)`).
   */
  restore(worldId: string, saveId: string, who: { isHost: boolean }): SaveRow {
    if (!who.isHost) throw new NotHostError();
    const s = this.getSave(saveId);
    if (!s || s.worldId !== worldId) throw new Error(`no save ${saveId} in this world`);
    const text = this.readSave(saveId);
    const row = this.addSave(worldId, text, { restoredFrom: saveId, reason: "restore" })!;
    // Only once the restore save exists: a failed restore must not orphan a running server's saves.
    const w = this.mustWorld(worldId);
    this.db.update(worlds).set({ gen: w.gen + 1 }).where(eq(worlds.id, worldId)).run();
    return row;
  }

  /** Stores the last screenshot (PNG, at most MAX_THUMBNAIL_BYTES). */
  setThumbnail(worldId: string, png: Buffer): void {
    this.mustWorld(worldId);
    if (png.length > MAX_THUMBNAIL_BYTES) throw new Error("thumbnail too big");
    if (png.length < 24 || !png.subarray(0, 8).equals(PNG_MAGIC)) throw new Error("thumbnail is not a PNG");
    mkdirSync(this.worldDir(worldId), { recursive: true });
    const tmp = join(this.worldDir(worldId), "thumb.png.tmp");
    writeFileSync(tmp, png);
    renameSync(tmp, this.thumbnailPath(worldId));
    this.db.update(worlds).set({ hasThumbnail: 1 }).where(eq(worlds.id, worldId)).run();
  }

  thumbnailPath(worldId: string): string {
    return join(this.worldDir(worldId), "thumb.png");
  }

  /** Where the current launch generation's game server writes. */
  outDir(worldId: string): string {
    return join(this.liveDir(worldId), `out-${this.mustWorld(worldId).gen}`);
  }

  /** Prepare a party's game world for a game server start (see session.ts). */
  session(partyId: string, gameSlug: string, opts: WorldSessionOptions = {}): WorldSession {
    return new WorldSession(this, partyId, gameSlug, opts);
  }

  /** Bytes on disk for a world's kept saves (tests, ops). */
  diskBytes(worldId: string): number {
    const dir = join(this.worldDir(worldId), "saves");
    if (!existsSync(dir)) return 0;
    return readdirSync(dir).reduce((n, f) => n + statSync(join(dir, f)).size, 0);
  }

  private touch(worldId: string): void {
    this.db.update(worlds).set({ lastPlayedAt: this.now() }).where(eq(worlds.id, worldId)).run();
  }

  private prune(worldId: string): void {
    const all = this.db.select().from(saves).where(eq(saves.worldId, worldId)).orderBy(asc(saves.seq)).all();
    for (const old of all.slice(0, Math.max(0, all.length - this.keep))) {
      rmSync(this.savePath(worldId, old.id), { force: true });
      this.db.delete(saves).where(eq(saves.id, old.id)).run();
    }
  }

  private mustWorld(worldId: string): WorldRow {
    const w = this.getWorld(worldId);
    if (!w) throw new Error(`no world ${worldId}`);
    return w;
  }

  private worldDir(worldId: string): string {
    if (!/^w_[0-9a-f]{16}$/.test(worldId)) throw new Error("bad world id");
    return join(this.dataDir, "worlds", worldId);
  }

  private liveDir(worldId: string): string {
    return join(this.worldDir(worldId), "live");
  }

  private savePath(worldId: string, saveId: string): string {
    if (!/^s_[0-9a-f]{16}$/.test(saveId)) throw new Error("bad save id");
    return join(this.worldDir(worldId), "saves", `${saveId}.json`);
  }
}
