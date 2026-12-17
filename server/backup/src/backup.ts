/**
 * One backup (T-40): everything a party server needs to come back, sent to
 * an ObjectStore (local disk by default, R2 when its keys exist).
 *
 * - SQLite (the party database and the world index): an online snapshot
 *   through SQLite's backup API, safe while the server is writing.
 * - Game repos: a git bundle of every ref, only for a game whose refs or
 *   buildparty.json changed since the last backup (else the last bundle is
 *   reused), plus its buildparty.json and any uncommitted workspace files.
 * - World saves and thumbnails, call-out screenshots, playtest notes, served
 *   builds and local build objects: copied as they are.
 *
 * Skipped (rebuilt or transient): builds/, live/, live-patches/, running
 * worlds' live/ folders, games' .versions/ checkouts and .trash/, .godot/.
 */
import { existsSync, lstatSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statfsSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, sep } from "node:path";
import { backup as sqliteBackup, DatabaseSync } from "node:sqlite";
import { GAME_ID, gitRaw } from "../../gamestore/src/git.ts";
import { LocalObjectStore, type ObjectStore } from "../../gamestore/src/objects.ts";
import { blobKey, BLOB_PREFIX, FORMAT, idFor, listBackups, PENDING_PREFIX, MANIFEST_PREFIX, readManifest, sha256, type Area, type Entry, type GameEntry, type Manifest } from "./manifest.ts";
import { areaRoots, COPIED, type DataPaths } from "./paths.ts";

export interface BackupOptions {
  paths: DataPaths;
  objects: ObjectStore;
  reason: Manifest["reason"];
  now?: () => number;
  log?: (line: string) => void;
  /** Local stores only: skip the backup (an error) when the disk has less free space than this. Default 200 MB. */
  minFreeBytes?: number;
}

/** Free bytes on the filesystem that holds `dir` (or its nearest existing parent). */
export function freeBytes(dir: string): number {
  let d = dir;
  while (!existsSync(d) && dirname(d) !== d) d = dirname(d);
  const s = statfsSync(d);
  return Number(s.bavail) * Number(s.bsize);
}

/** Files under `root`/`rel`, as slash paths relative to root. Symlinks are skipped (never followed out of the data dir). */
function walk(root: string, rel: string, skip: (rel: string) => boolean = () => false): string[] {
  const out: string[] = [];
  const go = (r: string) => {
    const abs = r ? join(root, r) : root;
    if (!existsSync(abs)) return;
    for (const d of readdirSync(abs, { withFileTypes: true })) {
      const p = r ? `${r}/${d.name}` : d.name;
      if (skip(p) || d.name.includes(".tmp-")) continue;
      if (d.isDirectory()) go(p);
      else if (d.isFile()) out.push(p);
    }
  };
  go(rel);
  return out.sort();
}

/** Online snapshot of a live SQLite file (WAL included) into a temp file; returns its bytes. */
async function snapshotSqlite(src: string): Promise<Buffer> {
  const dir = mkdtempSync(join(tmpdir(), "bp-backup-sqlite-"));
  try {
    const dest = join(dir, "snap.sqlite");
    const db = new DatabaseSync(src);
    try {
      await sqliteBackup(db, dest);
    } finally {
      db.close();
    }
    // A damaged database must not become the newest backup.
    const check = new DatabaseSync(dest);
    let ok: unknown;
    try {
      ok = (check.prepare("PRAGMA quick_check").get() as { quick_check?: unknown } | undefined)?.quick_check;
    } finally {
      check.close();
    }
    if (ok !== "ok") throw new Error(`SQLite check failed for ${src}: ${String(ok)}; backup not taken`);
    return readFileSync(dest);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Game ids in the store: <gamesDir>/<id>.git with a HEAD (as GameStore.list() sees them). */
export function gameIds(gamesDir: string): string[] {
  if (!existsSync(gamesDir)) return [];
  return readdirSync(gamesDir)
    .filter((n) => n.endsWith(".git") && !n.startsWith(".") && GAME_ID.test(n.slice(0, -4)) && existsSync(join(gamesDir, n, "HEAD")))
    .map((n) => n.slice(0, -4))
    .sort();
}

/** Uncommitted changes in a game's workspace: files to copy and tracked files deleted. */
function workspaceChanges(ws: string): { files: string[]; deleted: string[] } {
  if (!existsSync(join(ws, ".git"))) return { files: [], deleted: [] };
  const out = gitRaw(["status", "--porcelain=v1", "-z", "--untracked-files=all", "--no-renames", "--ignored=no"], { cwd: ws }).stdout.toString("utf8");
  const files: string[] = [];
  const deleted: string[] = [];
  for (const rec of out.split("\0")) {
    if (rec.length < 4) continue;
    const p = rec.slice(3);
    let st;
    try {
      st = lstatSync(join(ws, p));
    } catch {
      deleted.push(p);
      continue;
    }
    if (st.isFile()) files.push(p);
  }
  return { files: files.sort(), deleted: deleted.sort() };
}

export async function runBackup(o: BackupOptions): Promise<Manifest> {
  const now = o.now ?? Date.now;
  const started = Date.now();
  const createdMs = now();
  const id = idFor(createdMs);
  const { paths, objects } = o;
  if (objects instanceof LocalObjectStore) {
    const min = o.minFreeBytes ?? 200 * 1024 * 1024;
    const free = freeBytes(objects.root);
    if (free < min) throw new Error(`skipped: only ${mb(free)} free where backups are kept (${objects.root}), under the ${mb(min)} floor (BACKUP_MIN_FREE_MB); a backup could fill the data volume`);
  }
  const pending = `${PENDING_PREFIX}${id}.json`;
  await objects.put(pending, Buffer.from(JSON.stringify({ id, startedAt: new Date(createdMs).toISOString() })));

  const known = new Set((await objects.list(BLOB_PREFIX)).map((k) => k.slice(k.lastIndexOf("/") + 1)));
  let last: Manifest | undefined;
  const all = await listBackups(objects);
  for (const b of all.reverse()) {
    try {
      last = await readManifest(objects, b.id);
      break;
    } catch {
      // An unreadable manifest is skipped; an older one may still be good.
    }
  }

  const entries: Entry[] = [];
  let uploaded = 0;
  let uploadedBytes = 0;
  const add = async (area: Area, path: string, kind: Entry["kind"], body: Buffer) => {
    const sha = sha256(body);
    if (!known.has(sha)) {
      await objects.put(blobKey(sha), body);
      known.add(sha);
      uploaded++;
      uploadedBytes += body.length;
    }
    entries.push({ area, path, kind, sha256: sha, size: body.length });
    return sha;
  };
  const addFile = async (area: Area, root: string, rel: string) => {
    let body: Buffer;
    try {
      body = readFileSync(join(root, rel));
    } catch (e) {
      // Removed between the listing and the read (a save rotated out): not an error.
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return;
      throw e;
    }
    await add(area, rel, "file", body);
  };

  try {
    // 1. SQLite, online.
    if (existsSync(paths.databasePath)) await add("db", basename(paths.databasePath), "sqlite", await snapshotSqlite(paths.databasePath));
    const worldsDb = join(paths.worldsDir, "worlds.db");
    if (existsSync(worldsDb)) await add("worlds", "worlds.db", "sqlite", await snapshotSqlite(worldsDb));

    // 2. World saves and thumbnails (not the running servers' live/ folders, not the index files).
    const worldSkip = (p: string) => /^worlds\.db(-wal|-shm|-journal)?$/.test(p) || /^worlds\/[^/]+\/live$/.test(p);
    for (const rel of walk(paths.worldsDir, "", worldSkip)) await addFile("worlds", paths.worldsDir, rel);

    // 3. Call-out shots, playtest notes, local build objects, served builds.
    const roots = areaRoots(paths);
    for (const c of COPIED) for (const rel of walk(roots[c.area], c.dir)) await addFile(c.area, roots[c.area], rel);
    for (const rel of walk(paths.playDir, "")) await addFile("play", paths.playDir, rel);

    // 4. Games: a bundle per changed game, its meta file, uncommitted work.
    const games: GameEntry[] = [];
    const lastGames = new Map((last?.games ?? []).map((g) => [g.id, g]));
    const lastEntries = new Map((last?.entries ?? []).filter((e) => e.kind === "bundle").map((e) => [e.sha256, e]));
    for (const gid of gameIds(paths.gamesDir)) {
      const repo = join(paths.gamesDir, `${gid}.git`);
      const refs = gitRaw(["for-each-ref", "--format=%(objectname) %(refname)"], { gitDir: repo }).stdout.toString("utf8");
      const metaPath = join(repo, "buildparty.json");
      const meta = existsSync(metaPath) ? readFileSync(metaPath) : undefined;
      const state = sha256(`${refs}\n${meta ? sha256(meta) : "-"}`);
      const g: GameEntry = { id: gid, state, reused: false, deleted: [] };
      const prev = lastGames.get(gid);
      const prevBundle = prev?.bundle ? lastEntries.get(prev.bundle) : undefined;
      if (prev && prev.state === state && (!prev.bundle || (prevBundle && known.has(prev.bundle)))) {
        g.reused = true;
        if (prevBundle) {
          g.bundle = prevBundle.sha256;
          entries.push({ ...prevBundle, area: "games", path: `${gid}.git.bundle` });
        }
      } else if (refs.trim()) {
        const dir = mkdtempSync(join(tmpdir(), "bp-backup-bundle-"));
        try {
          const file = join(dir, "game.bundle");
          gitRaw(["bundle", "create", "-q", file, "--all"], { gitDir: repo });
          g.bundle = await add("games", `${gid}.git.bundle`, "bundle", readFileSync(file));
        } finally {
          rmSync(dir, { recursive: true, force: true });
        }
      }
      if (meta) await add("games", `${gid}.git/buildparty.json`, "file", meta);
      try {
        const ws = join(paths.gamesDir, gid);
        const ch = workspaceChanges(ws);
        const real = realpathSync(ws);
        for (const f of ch.files) {
          // A file reached through a symlinked folder may point outside the game: skip it.
          if (!realpathSync(join(ws, f)).startsWith(real + sep)) continue;
          await addFile("games", paths.gamesDir, `${gid}/${f}`);
        }
        g.deleted = ch.deleted;
      } catch (e) {
        o.log?.(`[backup] ${gid}: uncommitted work not read (${(e as Error).message.split("\n")[0]})`);
      }
      games.push(g);
    }

    const manifest: Manifest = {
      format: FORMAT,
      id,
      createdAt: new Date(createdMs).toISOString(),
      reason: o.reason,
      entries,
      games,
      totals: { files: entries.length, bytes: entries.reduce((s, e) => s + e.size, 0), uploaded, uploadedBytes, ms: Date.now() - started },
    };
    await objects.put(`${MANIFEST_PREFIX}${id}.json`, Buffer.from(JSON.stringify(manifest, null, 1)));
    const t = manifest.totals;
    o.log?.(`[backup] backup ${id} (${o.reason}) done: ${t.files} files, ${mb(t.bytes)}, ${t.uploaded} new (${mb(t.uploadedBytes)}), ${games.length} games, ${t.ms} ms, to ${objects.describe}`);
    return manifest;
  } finally {
    await objects.delete(pending).catch(() => undefined);
  }
}

export const mb = (n: number) => `${(n / 1024 / 1024).toFixed(n < 1024 * 1024 ? 2 : 1)} MB`;

