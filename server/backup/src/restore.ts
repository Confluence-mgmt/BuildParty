/**
 * Restore (T-40): `backup restore --at <time>` puts the newest backup taken at
 * or before <time> into an empty data dir.
 *
 * 1. Every file is downloaded into a staging folder and its SHA-256 and size
 *    checked against the manifest; each SQLite snapshot must pass
 *    `PRAGMA integrity_check`. Any mismatch stops the restore before a single
 *    file reaches the data dir.
 * 2. A data dir that already holds data is refused (it may be live), unless
 *    `force`: then the current contents of each data folder move aside into
 *    a `.pre-restore-<time>/` folder inside it (same filesystem, kept, never
 *    deleted).
 * 3. Files are written; each game repo is rebuilt from its bundle, its
 *    workspace checked out on main, and uncommitted work put back on top.
 */
import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { gitRaw } from "../../gamestore/src/git.ts";
import type { ObjectStore } from "../../gamestore/src/objects.ts";
import { GameStore } from "../../gamestore/src/store.ts";
import { blobKey, idFor, listBackups, readManifest, sha256, type Area, type Manifest } from "./manifest.ts";
import { freeBytes, mb } from "./backup.ts";
import { areaRoots, type DataPaths } from "./paths.ts";

export interface RestoreOptions {
  objects: ObjectStore;
  paths: DataPaths;
  /** "latest", an ISO time, or a backup id. */
  at: string;
  force?: boolean;
  /** The local backup folder, which may sit inside the data dir: it does not count as data. */
  backupDir?: string;
  log?: (l: string) => void;
  now?: () => number;
}

export interface RestoreResult {
  manifest: Manifest;
  files: number;
  games: number;
  /** Where the data that was there before went (force only). */
  movedAside?: string;
}

/** The backup to restore for `at`. */
export async function pickBackup(objects: ObjectStore, at: string): Promise<string> {
  const all = await listBackups(objects);
  if (all.length === 0) throw new Error(`no backups in ${objects.describe}`);
  if (at === "latest") return all.at(-1)!.id;
  const exact = all.find((b) => b.id === at);
  if (exact) return exact.id;
  const t = Date.parse(at);
  if (Number.isNaN(t)) throw new Error(`--at must be "latest", a time like 2026-12-17T17:40:00Z, or a backup id; got ${JSON.stringify(at)}`);
  const hit = all.filter((b) => b.time <= t).at(-1);
  if (!hit) throw new Error(`no backup at or before ${new Date(t).toISOString()}; the oldest is ${new Date(all[0].time).toISOString()}`);
  return hit.id;
}

const isInside = (child: string, parent: string) => child === parent || child.startsWith(parent + sep);

/** Entries of `root` that count as data (lost+found, earlier .pre-restore folders, staging and the backup folder do not). */
function dataEntries(root: string, ignore: string[]): string[] {
  if (!existsSync(root)) return [];
  return readdirSync(root).filter((n) => {
    if (n === "lost+found" || n.startsWith(".pre-restore-") || n.startsWith(".restore-staging-")) return false;
    const abs = join(root, n);
    return !ignore.some((i) => isInside(i, abs));
  });
}

export async function restore(o: RestoreOptions): Promise<RestoreResult> {
  const log = o.log ?? (() => {});
  const { paths, objects } = o;
  const id = await pickBackup(objects, o.at);
  const m = await readManifest(objects, id);
  const roots: Record<Area, string> = { ...areaRoots(paths) };
  const target = (area: Area, p: string) => {
    const abs = resolve(roots[area], p);
    if (!isInside(abs, resolve(roots[area])) || abs === resolve(roots[area])) throw new Error(`bad path in backup manifest: ${area}:${p}`);
    return abs;
  };
  /**
   * The path to write or delete, after making its folder: the folder's real
   * path (symlinks resolved, e.g. one a game commits) must still be inside
   * the area's root, and the file itself must not be a symlink.
   */
  const safe = (area: Area, p: string) => {
    const abs = target(area, p);
    mkdirSync(roots[area], { recursive: true });
    const root = realpathSync(roots[area]);
    // Check the nearest folder that exists before creating any (mkdir would follow a symlink).
    let existing = dirname(abs);
    while (!existsSync(existing)) existing = dirname(existing);
    if (!isInside(realpathSync(existing), root)) throw new Error(`refused ${area}:${p}: its folder leads outside ${roots[area]} through a symlink`);
    mkdirSync(dirname(abs), { recursive: true });
    if (!isInside(realpathSync(dirname(abs)), root)) throw new Error(`refused ${area}:${p}: its folder leads outside ${roots[area]} through a symlink`);
    try {
      if (lstatSync(abs).isSymbolicLink()) rmSync(abs);
    } catch {
      // Not there yet.
    }
    return abs;
  };
  for (const e of m.entries) target(e.area, e.path);

  // 2a. Is there data already? (checked before downloading anything)
  const ignore = [o.backupDir ? resolve(o.backupDir) : ""].filter(Boolean);
  const distinct = [...new Set(Object.values(roots).map((r) => resolve(r)))];
  // A root inside another root is covered by the outer one.
  const tops = distinct.filter((r) => !distinct.some((x) => x !== r && isInside(r, x)));
  const found = tops.flatMap((r) => dataEntries(r, ignore).map((n) => join(r, n)));
  if (found.length && !o.force) {
    throw new Error(
      `data dir ${paths.dataDir} is not empty (${found
        .slice(0, 4)
        .map((f) => relative(paths.dataDir, f) || f)
        .join(", ")}${found.length > 4 ? ", ..." : ""}): it may be live. Stop the server first; --force moves the current data aside and restores.`,
    );
  }

  // 1. Download and check everything into staging.
  mkdirSync(paths.dataDir, { recursive: true });
  // Each distinct file once, plus each bundle twice more (the pack git fetch writes, and the checkout).
  const bundleBytes = m.entries.filter((e) => e.kind === "bundle").reduce((a, e) => a + e.size, 0);
  const need = [...new Map(m.entries.map((e) => [e.sha256, e.size])).values()].reduce((a, b) => a + b, 0) + 2 * bundleBytes;
  const free = freeBytes(paths.dataDir);
  if (free < need + 32 * 1024 * 1024) throw new Error(`not enough free space in ${paths.dataDir}: the backup needs ${mb(need)} plus 32 MB, ${mb(free)} free; nothing was restored`);
  const stamp = idFor((o.now ?? Date.now)());
  const stage = join(paths.dataDir, `.restore-staging-${stamp}`);
  mkdirSync(stage, { recursive: true });
  try {
    const staged = new Map<string, string>();
    for (const e of m.entries) {
      if (staged.has(e.sha256)) continue;
      const body = await objects.get(blobKey(e.sha256));
      if (!body) throw new Error(`backup ${id} is missing the file for ${e.area}:${e.path}`);
      if (body.length !== e.size || sha256(body) !== e.sha256) throw new Error(`hash mismatch for ${e.area}:${e.path} in backup ${id}: the stored copy is damaged or was changed; nothing was restored`);
      const f = join(stage, e.sha256);
      writeFileSync(f, body);
      staged.set(e.sha256, f);
    }
    for (const e of m.entries.filter((x) => x.kind === "sqlite")) {
      const check = join(stage, `check-${e.sha256}.sqlite`);
      copyFileSync(staged.get(e.sha256)!, check);
      const db = new DatabaseSync(check);
      let ok: unknown;
      try {
        ok = (db.prepare("PRAGMA integrity_check").get() as { integrity_check?: unknown } | undefined)?.integrity_check;
      } finally {
        db.close();
      }
      if (ok !== "ok") throw new Error(`SQLite integrity check failed for ${e.area}:${e.path}: ${String(ok)}`);
    }

    // 2b. Move the old data aside (force).
    let movedAside: string | undefined;
    if (found.length) {
      // Into a folder inside the same root: a rename on one filesystem, never a copy.
      const asides: string[] = [];
      for (const f of found) {
        const aside = join(dirname(f), `.pre-restore-${stamp}`);
        mkdirSync(aside, { recursive: true });
        renameSync(f, join(aside, relative(dirname(f), f)));
        if (!asides.includes(aside)) asides.push(aside);
      }
      movedAside = asides.find((a) => dirname(a) === paths.dataDir) ?? asides[0];
      log(`[backup] moved the data that was there to ${asides.join(", ")}`);
    }

    // 3. Write files (game workspaces come after their repos).
    const gameIds = new Set(m.games.map((g) => g.id));
    const isWorkspaceFile = (area: Area, p: string) => area === "games" && gameIds.has(p.split("/")[0]);
    // Each staged file is moved into place on its last use (copied before that): no second full copy.
    const uses = new Map<string, number>();
    // A sha that is also a bundle stays staged for git fetch: always copied, never moved.
    const bundles = new Set(m.games.map((g) => g.bundle).filter((b): b is string => !!b));
    for (const e of m.entries) if (e.kind !== "bundle" && !bundles.has(e.sha256)) uses.set(e.sha256, (uses.get(e.sha256) ?? 0) + 1);
    const place = (sha: string, to: string) => {
      const left = (uses.get(sha) ?? 1) - 1;
      uses.set(sha, left);
      if (left === 0) renameSync(staged.get(sha)!, to);
      else copyFileSync(staged.get(sha)!, to);
    };
    let files = 0;
    for (const e of m.entries) {
      if (e.kind === "bundle" || isWorkspaceFile(e.area, e.path)) continue;
      place(e.sha256, safe(e.area, e.path));
      files++;
    }
    mkdirSync(paths.gamesDir, { recursive: true });
    const store = new GameStore({ root: paths.gamesDir });
    for (const g of m.games) {
      const repo = store.repoDir(g.id);
      mkdirSync(repo, { recursive: true });
      gitRaw(["init", "-q", "--bare", "-b", "main", repo]);
      if (g.bundle) {
        const bundle = staged.get(g.bundle);
        if (!bundle) throw new Error(`backup ${id} lists no bundle file for ${g.id}`);
        gitRaw(["bundle", "verify", "-q", bundle], { gitDir: repo });
        gitRaw(["fetch", "-q", bundle, "+refs/*:refs/*"], { gitDir: repo });
        store.workspace(g.id);
      }
      for (const e of m.entries) {
        if (e.area !== "games" || !e.path.startsWith(`${g.id}/`)) continue;
        place(e.sha256, safe("games", e.path));
        files++;
      }
      for (const d of g.deleted) {
        const p = target("games", `${g.id}/${d}`);
        if (existsSync(dirname(p))) rmSync(safe("games", `${g.id}/${d}`), { force: true });
      }
    }
    log(`[backup] restored backup ${id} (${m.createdAt}, ${m.reason}): ${files} files, ${m.games.length} games, ${mb(m.totals?.bytes ?? 0)} into ${paths.dataDir}`);
    return { manifest: m, files, games: m.games.length, movedAside };
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}
