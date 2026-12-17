// games/<slug>/.buildparty/assets.json: every asset with its provider, model,
// prompt, seed, cost and license note. Written atomically after each asset.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { AssetRecord, Manifest } from "./types.ts";

export function manifestPath(gameDir: string): string {
  return join(gameDir, ".buildparty", "assets.json");
}

export function readManifest(gameDir: string): Manifest {
  const p = manifestPath(gameDir);
  if (!existsSync(p)) return { version: 1, assets: [] };
  const m = JSON.parse(readFileSync(p, "utf8")) as Manifest;
  if (m.version !== 1 || !Array.isArray(m.assets)) throw new Error(`${p}: not a version 1 asset manifest`);
  return m;
}

export function writeManifest(gameDir: string, m: Manifest): void {
  const p = manifestPath(gameDir);
  mkdirSync(dirname(p), { recursive: true });
  // Unique per write: parallel workers (one process or several) never share a temp file.
  const tmp = `${p}.tmp-${process.pid}-${Math.random().toString(36).slice(2)}`;
  writeFileSync(tmp, JSON.stringify(m, null, 2) + "\n");
  renameSync(tmp, p);
}

/** Adds or replaces (same id) one record. */
export function recordAsset(gameDir: string, rec: AssetRecord): Manifest {
  const m = readManifest(gameDir);
  m.assets = m.assets.filter((a) => a.id !== rec.id);
  m.assets.push(rec);
  writeManifest(gameDir, m);
  return m;
}

export function findReusable(gameDir: string, key: string): AssetRecord | undefined {
  return readManifest(gameDir).assets.find((a) => a.key === key && existsSync(join(gameDir, a.file)));
}
