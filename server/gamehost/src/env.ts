/**
 * Builds the GameManager from the environment (the image sets these).
 *
 * - BP_GAME_HOST: auto (default) | local | edgegap | off. auto = edgegap when
 *   EDGEGAP_TOKEN is set, else local. edgegap without a token is skipped with a
 *   log line and local is used.
 * - Local: GODOT (binary), BP_WORLDS_DIR (folder of <slug>/project, imported;
 *   default /app/worlds in the image, else <repo>/games), BP_GAME_PORTS
 *   (9100-9199), BP_GAME_MEMORY_MB (512), BP_GAME_CPU_PERCENT (100),
 *   BP_GAME_MAX_RESTARTS (3), BP_GAME_DATA_DIR (os tmp).
 * - Both: BP_GAME_IDLE_MINUTES (10).
 * - Edgegap: EDGEGAP_TOKEN, EDGEGAP_APP (buildparty-worlds), EDGEGAP_PORT_NAME
 *   (gameport), EDGEGAP_LOCATION ("lat,lon" fallback), EDGEGAP_API.
 * Numbers marked [guess] in docs/decisions/0022-game-hosting.md.
 */
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { EdgegapGameHost } from "./edgegap.ts";
import { LocalGameHost, type LaunchSpec, type ReloadHook, type WorldsHook } from "./local.ts";
import { GameManager, type ManagerOptions } from "./manager.ts";
import { parsePortRange, PortPool } from "./ports.ts";
import { jsonLogPrinter, LogBook } from "./util.ts";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

function num(env: NodeJS.ProcessEnv, name: string, fallback: number): number {
  const raw = env[name];
  if (raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) throw new Error(`${name} must be a number >= 0, got ${raw}`);
  return n;
}

/** Where a game's runnable project lives: <worlds>/<slug>/project (image) or <worlds>/<slug> (repo). */
export function gameProjectDir(worldsDir: string, slug: string): string | undefined {
  for (const dir of [join(worldsDir, slug, "project"), join(worldsDir, slug)]) {
    if (existsSync(join(dir, "project.godot")) && existsSync(join(dir, ".godot"))) return dir;
  }
  return undefined;
}

export function defaultWorldsDir(env: NodeJS.ProcessEnv = process.env): string {
  if (env.BP_WORLDS_DIR) return resolve(env.BP_WORLDS_DIR);
  return existsSync("/app/worlds") ? "/app/worlds" : join(REPO, "games");
}

/**
 * T-28: where a party's own game is, from the game store (server/gamestore):
 * its workspace for "main", a checkout for a version. Undefined = not a store
 * game (or not imported yet): the worlds folder is used.
 */
export type ProjectResolver = (gameSlug: string, version: string) => string | undefined;

/** Godot as a headless game server for one party (T-18's Net flags). */
export function godotLaunch(godot: string, worldsDir: string, projects?: ProjectResolver) {
  return (i: { gameSlug: string; version?: string; port: number; token: string; maxPlayers: number; projectDir?: string }): LaunchSpec | undefined => {
    // T-20: a hot-reload restart runs the new build from LiveReload's folder; T-28: then the game store.
    const dir = i.projectDir ?? projects?.(i.gameSlug, i.version ?? "main") ?? gameProjectDir(worldsDir, i.gameSlug);
    if (!dir) return undefined;
    return {
      cmd: godot,
      args: ["--headless", "--path", dir, "--", "--server", `--port=${i.port}`, `--token=${i.token}`, `--max-players=${i.maxPlayers}`],
    };
  };
}

export interface FromEnvResult {
  manager?: GameManager;
  /** Plain words on what was picked, for the startup log. */
  summary: string;
}

export function createGameManagerFromEnv(
  env: NodeJS.ProcessEnv = process.env,
  opts: ManagerOptions & { print?: boolean; worlds?: WorldsHook; reload?: ReloadHook; projects?: ProjectResolver } = {},
): FromEnvResult {
  const want = (env.BP_GAME_HOST || "auto").toLowerCase();
  if (want === "off") return { summary: "game servers off (BP_GAME_HOST=off)" };
  const logs = new LogBook(500, opts.print === false ? undefined : jsonLogPrinter);
  const { worlds, reload, projects, print: _print, ...rest } = opts;
  const managerOpts: ManagerOptions = { idleMs: num(env, "BP_GAME_IDLE_MINUTES", 10) * 60_000, ...rest };
  let note = "";
  if (want === "edgegap" || want === "auto") {
    if (env.EDGEGAP_TOKEN) {
      const host = new EdgegapGameHost({
        token: env.EDGEGAP_TOKEN,
        app: env.EDGEGAP_APP || "buildparty-worlds",
        portName: env.EDGEGAP_PORT_NAME || "gameport",
        fallbackLocation: env.EDGEGAP_LOCATION || undefined,
        baseUrl: env.EDGEGAP_API || undefined,
        logs,
      });
      return { manager: new GameManager(host, managerOpts), summary: `game servers on Edgegap (app ${env.EDGEGAP_APP || "buildparty-worlds"})` };
    }
    if (want === "edgegap") note = " (edgegap skipped: no EDGEGAP_TOKEN)";
  } else if (want !== "local") {
    throw new Error(`BP_GAME_HOST must be auto, local, edgegap or off, got ${env.BP_GAME_HOST}`);
  }
  const godot = env.GODOT || env.BP_GODOT || "godot";
  const worldsDir = defaultWorldsDir(env);
  const range = parsePortRange(env.BP_GAME_PORTS || "9100-9199");
  let manager: GameManager | undefined;
  const host = new LocalGameHost({
    worlds,
    reload,
    onNotice: (partyId, text) => manager?.notice(partyId, text),
    ports: new PortPool(range.from, range.to),
    launch: godotLaunch(godot, worldsDir, projects),
    dataRoot: env.BP_GAME_DATA_DIR || join(tmpdir(), "bp-worlds"),
    memoryMb: num(env, "BP_GAME_MEMORY_MB", 512),
    cpuPercent: num(env, "BP_GAME_CPU_PERCENT", 100),
    maxRestarts: num(env, "BP_GAME_MAX_RESTARTS", 3),
    logs,
  });
  manager = new GameManager(host, managerOpts);
  return { manager, summary: `game servers local (${worldsDir}, ports ${range.from}-${range.to})${note}${worlds ? ", world saves on" : ""}` };
}
