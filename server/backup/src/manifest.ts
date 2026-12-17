/**
 * Backup manifests (T-40). One JSON file per backup at
 * `backups/manifests/<id>.json`; file contents are content-addressed blobs at
 * `backups/blobs/<sha[0:2]>/<sha256>`, so an unchanged file is stored once
 * however many backups list it.
 */
import { createHash } from "node:crypto";
import { checkGameId } from "../../gamestore/src/git.ts";
import type { ObjectStore } from "../../gamestore/src/objects.ts";

export const FORMAT = "buildparty-backup/1";
export const PREFIX = "backups/";
export const MANIFEST_PREFIX = `${PREFIX}manifests/`;
export const BLOB_PREFIX = `${PREFIX}blobs/`;
export const PENDING_PREFIX = `${PREFIX}pending/`;

/** Which root a path is relative to (paths.ts areaRoots): the database's folder, worlds, games, data dir, served builds, the games dir's parent. */
export type Area = "db" | "worlds" | "games" | "data" | "play" | "side";
export const AREAS: Area[] = ["db", "worlds", "games", "data", "play", "side"];

export interface Entry {
  area: Area;
  path: string;
  kind: "sqlite" | "bundle" | "file";
  sha256: string;
  size: number;
}

export interface GameEntry {
  id: string;
  /** sha256 of the repo's refs and its buildparty.json: unchanged = the last bundle is reused. */
  state: string;
  /** sha256 of the git bundle (also an Entry), absent for a repo with no commits. */
  bundle?: string;
  /** True when the bundle came from an earlier backup (the game had not changed). */
  reused: boolean;
  /** Tracked files deleted in the workspace but not yet committed. */
  deleted: string[];
}

export interface Manifest {
  format: typeof FORMAT;
  id: string;
  createdAt: string;
  reason: "interval" | "shutdown" | "manual";
  entries: Entry[];
  games: GameEntry[];
  totals: { files: number; bytes: number; uploaded: number; uploadedBytes: number; ms: number };
}

export const sha256 = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
export const blobKey = (sha: string) => `${BLOB_PREFIX}${sha.slice(0, 2)}/${sha}`;

/** 2026-12-17T17:40:00.000Z -> 2026-12-17T17-40-00-000Z (a safe, sortable object key). */
export const idFor = (ms: number) => new Date(ms).toISOString().replace(/[:.]/g, "-");
const ID = /^(\d{4}-\d\d-\d\dT\d\d)-(\d\d)-(\d\d)-(\d{3})Z$/;
export function timeOf(id: string): number | undefined {
  const m = ID.exec(id);
  if (!m) return undefined;
  const t = Date.parse(`${m[1]}:${m[2]}:${m[3]}.${m[4]}Z`);
  return Number.isNaN(t) ? undefined : t;
}

/** A relative slash path with no "..", no empty or dot parts, nothing absolute. */
export function checkRel(p: string): string {
  if (typeof p !== "string" || p.length === 0 || p.length > 4096 || p.startsWith("/") || /[\0\\]/.test(p) || p.split("/").some((s) => s === "" || s === "." || s === ".."))
    throw new Error(`bad path in backup manifest: ${JSON.stringify(p)}`);
  return p;
}

/** Parses and checks a manifest read back from the store (it is not trusted blindly). */
export function parseManifest(text: string): Manifest {
  const m = JSON.parse(text) as Manifest;
  if (m.format !== FORMAT) throw new Error(`not a ${FORMAT} manifest (format ${JSON.stringify(m.format)})`);
  if (!ID.test(m.id) || !Array.isArray(m.entries) || !Array.isArray(m.games)) throw new Error("malformed backup manifest");
  for (const e of m.entries) {
    if (!AREAS.includes(e.area) || !["sqlite", "bundle", "file"].includes(e.kind) || !/^[0-9a-f]{64}$/.test(e.sha256) || !Number.isInteger(e.size) || e.size < 0) throw new Error(`malformed manifest entry ${JSON.stringify(e)}`);
    checkRel(e.path);
  }
  // Games: only the bundle, the meta file and workspace files (never anything under .git) may be written.
  const ids = new Set(m.games.map((g) => checkGameId(g.id)));
  for (const e of m.entries) {
    if (e.area !== "games") continue;
    const first = e.path.split("/")[0];
    const ok =
      (e.kind === "bundle" && e.path.endsWith(".git.bundle") && ids.has(e.path.slice(0, -".git.bundle".length))) ||
      (e.kind === "file" && first.endsWith(".git") && ids.has(first.slice(0, -4)) && e.path === `${first}/buildparty.json`) ||
      (e.kind === "file" && ids.has(first) && e.path.startsWith(`${first}/`) && !e.path.split("/").includes(".git"));
    if (!ok) throw new Error(`bad path in backup manifest: games:${e.path} (${e.kind})`);
  }
  for (const g of m.games) {
    checkGameId(g.id);
    if ((g.deleted ?? []).some((d) => d.split("/").includes(".git"))) throw new Error(`bad path in backup manifest: deleted file under .git in ${g.id}`);
    if (g.bundle !== undefined && !/^[0-9a-f]{64}$/.test(g.bundle)) throw new Error(`malformed game entry ${g.id}`);
    for (const d of g.deleted ?? []) checkRel(d);
  }
  return m;
}

export interface BackupInfo {
  id: string;
  time: number;
}

/** Every backup in the store, oldest first. */
export async function listBackups(objects: ObjectStore): Promise<BackupInfo[]> {
  const out: BackupInfo[] = [];
  for (const k of await objects.list(MANIFEST_PREFIX)) {
    const name = k.slice(MANIFEST_PREFIX.length);
    if (!name.endsWith(".json")) continue;
    const id = name.slice(0, -5);
    const time = timeOf(id);
    if (time !== undefined) out.push({ id, time });
  }
  return out.sort((a, b) => a.time - b.time);
}

export async function readManifest(objects: ObjectStore, id: string): Promise<Manifest> {
  const b = await objects.get(`${MANIFEST_PREFIX}${id}.json`);
  if (!b) throw new Error(`backup ${id} has no manifest`);
  return parseManifest(b.toString("utf8"));
}
