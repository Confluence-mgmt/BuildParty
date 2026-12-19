/**
 * T-45: desktop downloads of a Godot game (decision 0045).
 *
 *   GET /games/:id/desktop/:platform?version=<tag>[&party=<partyId>][&k=<link key>][&prepare=1]
 *   Authorization: Bearer <host or member token>   (the party), or none for a public/link game (T-29)
 *
 * The same people who may download the project (export.ts downloadAccess)
 * may download its desktop builds. platform: windows, linux or macos (unsigned).
 *
 * A version is built once per commit (Windows, Linux and macOS together, by
 * the Godot adapter's desktop export, sandboxed like the web export) into
 * <buildsDir>/<id>/<commit16>/ (zips only), one build at a time per server;
 * the 12 most recently downloaded builds are kept, older ones removed.
 *   200 application/zip   built: the platform's zip
 *   202 {state:"building"} started or still running (Retry-After: 10)
 *   ?prepare=1            JSON only: {state: "ready" | "building" | "failed", platforms}
 *   400 bad id, version or platform; 403 not allowed; 404 no such version, or not a Godot game;
 *   409 {state:"failed"} the last build of this commit failed (retried after 10 minutes);
 *   429 more than 4 builds started a minute; 503 another game is building.
 */
import type express from "express";
import type { Request, Response } from "express";
import { createReadStream, existsSync, lstatSync, mkdirSync, readdirSync, rmSync, statSync, utimesSync } from "node:fs";
import { join } from "node:path";
import { pipeline } from "node:stream";
import { GAME_ID, NotFoundError, VERSION, type GameStore } from "../../gamestore/src/index.ts";
import { engineFor } from "../../engines/registry.ts";
import { DESKTOP_PLATFORMS, isDesktopPlatform, missingDesktopTemplates, PLATFORM_INFO, readDesktopManifest, type DesktopExportOptions, type DesktopExportResult } from "../../engines/godot/export-desktop/index.ts";
import { godotEngine } from "../../engines/godot/adapter.ts";
import { downloadAccess, type ExportDeps } from "./export.ts";
import { RateLimiter } from "./ratelimit.ts";

/** What builds a desktop export: the Godot adapter's `desktop()` (GodotAdapter). */
export interface DesktopExporter {
  desktop(gameDir: string, outDir: string, opts?: DesktopExportOptions): Promise<DesktopExportResult>;
}

export interface DesktopDeps extends Pick<ExportDeps, "store" | "ensureRoom" | "allow"> {
  games: GameStore;
  exporter: DesktopExporter;
  /** Where builds are kept (<id>/<version>-<commit12>/). */
  buildsDir: string;
  /** Build starts per minute per party or address (default 4). */
  perMinute?: number;
  /** Builds kept on disk (zips only, each ~0.3 GB); the least recently downloaded go first (default 12). */
  maxBuilds?: number;
  /** A failed commit is not rebuilt before this (default 10 minutes). */
  retryMs?: number;
  log?: (line: string) => void;
  now?: () => number;
}

/** Desktop links for a game page: one per platform, the macOS one marked unsigned. */
export function desktopLinks(slug: string, version: string, linkKey?: string): { platform: string; label: string; url: string; unsigned: boolean; note?: string }[] {
  const enc = encodeURIComponent;
  const k = linkKey ? `&k=${enc(linkKey)}` : "";
  return DESKTOP_PLATFORMS.map((p) => ({
    platform: p,
    label: PLATFORM_INFO[p].label,
    url: `/games/${enc(slug)}/desktop/${p}?version=${enc(version)}${k}`,
    unsigned: !PLATFORM_INFO[p].signed && p === "macos",
    ...(PLATFORM_INFO[p].note ? { note: PLATFORM_INFO[p].note } : {}),
  }));
}

/**
 * The party server's desktop builds from the environment: on when GODOT (or
 * BP_GODOT) is set and the desktop export templates are installed
 * (scripts/ci/install-godot.sh --desktop-templates), unless BP_DESKTOP_BUILDS=off.
 */
export function desktopFromEnv(env: NodeJS.ProcessEnv, buildsDir: string, log?: (l: string) => void): { exporter: DesktopExporter; buildsDir: string } | undefined {
  const godot = env.GODOT || env.BP_GODOT;
  if ((env.BP_DESKTOP_BUILDS ?? "").toLowerCase() === "off" || !godot) return undefined;
  const missing = missingDesktopTemplates(DESKTOP_PLATFORMS, env);
  if (missing.length) {
    log?.(`desktop downloads off: no export templates ${missing.join(", ")} (scripts/ci/install-godot.sh --desktop-templates)`);
    return undefined;
  }
  log?.(`desktop downloads on (builds in ${buildsDir})`);
  return { exporter: godotEngine({ godot }), buildsDir };
}

/** Marks a build as just used (its folder's time orders the pruning). */
function touch(dir: string): void {
  try {
    const t = new Date();
    utimesSync(dir, t, t);
  } catch {
    /* gone */
  }
}

/** Keeps the `max` most recently used builds under buildsDir (<id>/<commit>/), never `keep`. */
export function prune(buildsDir: string, max: number, keep: string, log?: (l: string) => void): string[] {
  const all: { dir: string; at: number }[] = [];
  const isDir = (p: string) => lstatSync(p, { throwIfNoEntry: false })?.isDirectory() ?? false;
  for (const id of readdirSync(buildsDir)) {
    const g = join(buildsDir, id);
    if (!isDir(g)) continue;
    for (const b of readdirSync(g)) {
      const dir = join(g, b);
      if (!b.startsWith(".") && isDir(dir) && readDesktopManifest(dir)) all.push({ dir, at: lstatSync(dir).mtimeMs });
    }
  }
  const others = all.filter((x) => x.dir !== keep).sort((a, b) => b.at - a.at);
  const gone = others.slice(Math.max(0, max - 1)).map((x) => x.dir);
  for (const dir of gone) {
    rmSync(dir, { recursive: true, force: true });
    log?.(`desktop build ${dir} removed (over ${max} kept)`);
  }
  return gone;
}

export function mountDesktop(app: express.Application, d: DesktopDeps): void {
  const limit = new RateLimiter((d.perMinute ?? 4) / 60, d.perMinute ?? 4);
  const now = d.now ?? Date.now;
  const retryMs = d.retryMs ?? 10 * 60_000;
  /** key (<id>/<version>-<commit12>) -> running build, or when it failed. */
  const building = new Map<string, Promise<void>>();
  const failed = new Map<string, number>();
  let running = 0;

  app.get("/games/:id/desktop/:platform", async (req: Request, res: Response) => {
    const id = String(req.params.id);
    const platform = String(req.params.platform);
    const version = typeof req.query.version === "string" ? req.query.version : "";
    if (!GAME_ID.test(id) || !VERSION.test(version) || version === "main") return void res.status(400).json({ error: "bad game id or version (desktop builds are made from a saved version)" });
    if (!isDesktopPlatform(platform)) return void res.status(400).json({ error: `platform must be ${DESKTOP_PLATFORMS.join(", ")}` });
    const access = await downloadAccess(d, req, id);
    if (!access.ok) return void res.status(403).json({ error: access.error });
    let commit: string;
    let dir: string;
    let files: string[];
    try {
      commit = d.games.resolve(id, version);
      dir = d.games.checkout(id, version);
      // Only the commit's own files: a world runs from the same checkout and can add untracked ones.
      files = d.games.files(id, version);
    } catch (e) {
      if (e instanceof NotFoundError) return void res.status(404).json({ error: (e as Error).message });
      return void res.status(500).json({ error: "could not read that version" });
    }
    let godot = false;
    try {
      const engine = engineFor(dir);
      godot = engine.id === "godot" && engine.exportTargets.includes("desktop") && engine.isGameDir(dir);
    } catch {
      godot = false;
    }
    if (!godot) return void res.status(404).json({ error: "desktop builds are for Godot games" });

    // Once per commit: two tags on one commit share a build.
    const key = `${id}/${commit.slice(0, 16)}`;
    const out = join(d.buildsDir, id, commit.slice(0, 16));
    const manifest = readDesktopManifest(out);
    const prepare = req.query.prepare === "1";
    const platforms = DESKTOP_PLATFORMS.map((p) => ({ platform: p, label: PLATFORM_INFO[p].label, signed: PLATFORM_INFO[p].signed }));
    if (manifest) {
      const b = manifest.platforms.find((p) => p.id === platform);
      if (prepare) return void res.status(200).json({ state: "ready", platforms });
      if (!b) return void res.status(404).json({ error: `this build has no ${platform} version` });
      const file = join(out, b.zip);
      if (!existsSync(file)) return void res.status(404).json({ error: "build missing" });
      touch(out);
      res.set({
        "content-type": "application/zip",
        "content-disposition": `attachment; filename="${id}-${version}-${platform}.zip"`,
        "content-length": String(statSync(file).size),
        "cache-control": "no-store",
        "x-game-commit": commit,
        "x-desktop-signed": String(b.signed),
      });
      pipeline(createReadStream(file), res, (e) => {
        if (e) res.destroy(e);
      });
      return;
    }
    if (building.has(key)) return void res.status(202).set("retry-after", "10").json({ state: "building", platforms });
    const failedAt = failed.get(key);
    if (failedAt !== undefined && now() - failedAt < retryMs) return void res.status(409).json({ state: "failed", error: "the desktop build of this version failed; it is tried again in a few minutes", platforms });
    if (running >= 1) return void res.status(503).set("retry-after", "30").json({ error: "the server is building another game for desktop, try again in a minute" });
    // Keyed on the party only when the caller holds its seat; anyone else by address (a made-up party id is no new key).
    if (!limit.take(access.partyId || req.ip || "?")) return void res.status(429).json({ error: "too many desktop builds, try again in a minute" });
    running++;
    failed.delete(key);
    mkdirSync(join(d.buildsDir, id), { recursive: true });
    const t0 = now();
    const job = d.exporter
      .desktop(dir, out, { slug: id, version, files, keepFolders: false, logFile: join(d.buildsDir, id, `${commit.slice(0, 16)}.export.log`), log: d.log })
      .then(
        (r) => {
          if (!r.ok) {
            failed.set(key, now());
            d.log?.(`desktop build of ${key} failed: ${r.detail}`);
          } else {
            d.log?.(`desktop build of ${key} in ${((now() - t0) / 1000).toFixed(1)} s`);
            try {
              prune(d.buildsDir, d.maxBuilds ?? 12, out, d.log);
            } catch (e) {
              d.log?.(`desktop builds: prune failed: ${(e as Error).message}`);
            }
          }
        },
        (e) => {
          failed.set(key, now());
          d.log?.(`desktop build of ${key} failed: ${(e as Error).message}`);
        },
      )
      .finally(() => {
        running--;
        building.delete(key);
      });
    building.set(key, job);
    res.status(202).set("retry-after", "10").json({ state: "building", platforms });
  });
}
