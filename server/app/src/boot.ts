/**
 * The party server's production wiring, from the environment (`npm start`
 * runs it through main.ts). T-26: a function, so the world e2e boots exactly
 * this, with a scripted lane agent in place of the harness CLI.
 */
import { dirname, join } from "node:path";
import { WorldStore, worldsRouter } from "../../worlds/src/index.ts";
import { loadConfig } from "./config.ts";
import { createPartyServer } from "./server.ts";
import { createGameManagerFromEnv, worldLauncher } from "./game.ts";
import { partyAgents } from "./agents.ts";
import { assetCover, worldScreenshot } from "./gallery.ts";
import { LiveWorlds } from "./live.ts";
import { playBuilderFromEnv } from "./webbuild.ts";
import { desktopFromEnv } from "./desktop.ts";
import { adoptFolders, GameStore, objectStoreFromEnv, storeProjects } from "../../gamestore/src/index.ts";
import { pathsFromEnv, restoreOnBoot, startBackupsFromEnv } from "../../backup/src/index.ts";
import type { AgentDeps } from "./agents.ts";
import { workersMode } from "./workers.ts";
import { migrateFile, MigrationError } from "./migrate.ts";
import { gracefulShutdown } from "./shutdown.ts";

/** T-44: boot refuses to start on a failed migration (main.ts exits 1; on Fly the deploy fails its health check, data untouched). */
export class BootRefused extends Error {}

export interface AppOverrides {
  /** The harness the party's agents run (default: `harness run`, fake with BUILDPARTY_MODELS=fake). */
  harness?: AgentDeps["harness"];
  /** Prepares and publishes a party's build (default: the kit, exported for the web when GODOT is set, else a dry play page; T-33). */
  builder?: AgentDeps["builder"];
}

/** Boots the party server from the environment; resolves once it listens. */
export async function startApp(overrides: AppOverrides = {}): Promise<{ port: number; close(): Promise<void> }> {
  const config = loadConfig();
  // T-40: BACKUP_RESTORE_AT=<backup id or time> restores a backup before anything opens the data (docs/ops/backup.md).
  if (config.databasePath !== ":memory:") await restoreOnBoot(process.env, pathsFromEnv(process.env));
  // T-44: migrations before anything opens the data, under an exclusive lock (decision 0044).
  if (config.databasePath !== ":memory:") {
    try {
      const m = migrateFile(config.databasePath, undefined, { lockTimeoutMs: Number(process.env.MIGRATION_LOCK_TIMEOUT_MS) || 15_000 });
      console.log(`[buildparty] database at migration ${m.to}${m.applied.length ? ` (applied ${m.applied.join(", ")})` : ""}`);
    } catch (e) {
      const why = e instanceof MigrationError ? e.message : `migration error: ${(e as Error).message}`;
      throw new BootRefused(`refusing to start: ${why}`);
    }
  }
  // T-28: every party game is its own git repo (<gamesDir>/<slug>.git) with its
  // workspace at <gamesDir>/<slug>/; builds in R2 when R2 keys exist, else on disk.
  const gameStore = new GameStore({
    root: config.gamesDir,
    objects: objectStoreFromEnv(process.env, join(dirname(config.databasePath), "objects")),
  });
  const adopted = adoptFolders(gameStore).filter((i) => i.status !== "skipped");
  for (const i of adopted) console.log(`[buildparty] game store: ${i.id} ${i.status}${i.detail ? ` (${i.detail})` : ""}`);
  console.log(`[buildparty] game store at ${gameStore.root}, builds ${gameStore.objects?.describe}`);
  // The real agents (T-15): buddies, Director, realize together, the dry build to a play link.
  // T-24: game worlds (saves on the data volume next to the party database).
  // T-22: one game server per party; its local adapter saves through `worlds`,
  // and the launcher starts a server on "Continue" and restarts it on "Restore".
  const worldsDir = process.env.WORLDS_DIR || join(dirname(config.databasePath), "worlds");
  const worlds = new WorldStore({ dataDir: worldsDir });
  // T-20b: hot reload into parties' worlds (local game host only; BP_HOT_RELOAD=off turns it off).
  const dataDir = dirname(config.databasePath);
  const liveWorlds =
    (process.env.BP_HOT_RELOAD ?? "on").toLowerCase() === "off"
      ? undefined
      : new LiveWorlds({
          godot: process.env.GODOT || process.env.BP_GODOT || "godot",
          gamesDir: config.gamesDir,
          workDir: join(dataDir, "live"),
          patchDir: join(dataDir, "live-patches"),
          failureLog: join(dataDir, "live", "reload-failures.jsonl"),
        });
  const { manager: games, summary } = createGameManagerFromEnv(process.env, {
    worlds,
    projects: storeProjects(gameStore),
    ...(liveWorlds ? { reload: liveWorlds.hook() } : {}),
  });
  const live = games?.kind === "local" ? liveWorlds : undefined;
  console.log(`[buildparty] ${summary}${live ? ", hot reload on" : ""}`);
  // T-33: party builds (and so playtest versions and published games) are the real web export when there is Godot.
  const builder = overrides.builder ?? playBuilderFromEnv(process.env, (l) => console.log(`[buildparty] ${l}`));
  const app = createPartyServer(config, {
    games,
    gameStore,
    agents: (store) => partyAgents({ config, store, gameStore, live, ...overrides, builder }),
    live,
    // T-45: desktop downloads when GODOT and the desktop export templates are on this machine.
    desktop: desktopFromEnv(process.env, join(dataDir, "desktop-builds"), (l) => console.log(`[buildparty] ${l}`)),
    // T-30 remix: "is it published" comes from the gallery (T-29); a save is copied for "start from their world".
    remix: { worlds },
    // T-27 My games: last played = the newest world of the party (T-24).
    lastPlayed: (partyId) => worlds.listWorlds(partyId)[0]?.lastPlayedAt,
    // T-29: a game's default cover is its newest world screenshot; "new cover" goes through T-25.
    gallery: { screenshot: worldScreenshot(worlds), generateCover: assetCover() },
    routes: (express, store) =>
      express.use(
        worldsRouter({
          store: worlds,
          auth: {
            isHost: (p, t) => store.isHostToken(p, t),
            isMember: (p, t) => store.isSeat(p, t),
          },
          launcher: worldLauncher(games),
        }),
      ),
  });
  console.log(`[buildparty] agents: models ${config.models}, games in ${config.gamesDir}, builds at /play from ${config.playDir}`);
  // T-47: which workers build (BP_WORKERS; docs/features/ai-workers.md). A custom lane agent (the e2e) overrides it.
  const workers = workersMode(process.env);
  console.log(`[buildparty] workers: ${overrides.harness ? "custom lane agent" : `${workers.mode}${workers.paused ? " (AI building is paused)" : ""}`}: ${workers.reason}`);
  const port = await app.listen();
  console.log(`[buildparty] party server on ${config.host}:${port} (db ${config.databasePath})`);
  // T-40: backups every BACKUP_EVERY_MINUTES (default 15, 0 = off) and one on shutdown (docs/ops/backup.md).
  const backups = config.databasePath === ":memory:" ? undefined : startBackupsFromEnv(process.env, pathsFromEnv(process.env));
  console.log(`[buildparty] backups ${backups ? `every ${backups.everyMs / 60_000} min to ${backups.describe}` : "off"}`);

  let stopping = false;
  const close = async () => {
    await app.close();
    worlds.close();
    await backups?.stop();
  };
  for (const sig of ["SIGINT", "SIGTERM"] as const) {
    process.on(sig, () => {
      if (stopping) return;
      stopping = true;
      console.log(`[buildparty] ${sig}: shutting down`);
      // T-44: drain health, close (worlds save), close worlds, final backup; all under Fly's kill_timeout (30 s).
      void gracefulShutdown({
        drain: () => app.drain(),
        closeApp: () => app.close(),
        closeWorlds: () => worlds.close(),
        finalBackup: async (timeoutMs) => void (await backups?.stop({ final: true, timeoutMs })),
      }).then(({ ok }) => process.exit(ok ? 0 : 1));
    });
  }
  return { port, close };
}
