/**
 * T-22 glue: the party server's view of the game world manager
 * (server/gamehost). The rooms broadcast `game` messages; server.ts adds the
 * /play/:partyId proxy, the /worlds/<slug>/ web builds and the game routes.
 */
import type { GameMsg, PartyGame } from "@buildparty/protocol";
import { PROTOCOL_VERSION } from "@buildparty/protocol";
import type { GameManager, GameView } from "../../gamehost/src/index.ts";

export type { GameManager, GameView };
export { attachPlayProxy, createGameManagerFromEnv, defaultWorldsDir } from "../../gamehost/src/index.ts";

export function partyGame(v: GameView): PartyGame {
  return {
    status: v.status,
    url: v.url,
    version: v.version.slice(0, 64),
    gameSlug: v.gameSlug,
    token: v.token,
    players: v.players,
    restarts: v.restarts,
    ...(v.error ? { error: v.error.slice(0, 2000) } : {}),
  };
}

export function gameMessage(v: GameView): GameMsg {
  return { v: PROTOCOL_VERSION, type: "game", game: partyGame(v) };
}

/** What anyone may see about a party's world over HTTP: no token. */
export function publicGame(v: GameView | undefined) {
  if (!v) return { status: "stopped" as const, players: 0 };
  return { status: v.status, gameSlug: v.gameSlug, version: v.version, players: v.players, restarts: v.restarts, host: v.host, ...(v.error ? { error: v.error } : {}) };
}

/** The bit of a T-24 world row the launcher needs. */
export interface LaunchWorld {
  partyId: string;
  gameSlug: string;
}

const live = (v: GameView | undefined) => v?.status === "running" || v?.status === "starting";

/**
 * T-24's `WorldLauncher` on the game manager. "Continue a world" starts the
 * party's server on that world's game (its newest save loads on start);
 * "Restore" restarts a running server of that game so the restored save
 * loads. A world of another game never replaces a running one here: only the
 * host switches games, from the lobby's Join world.
 */
export function worldLauncher(games: GameManager | null | undefined) {
  return async (world: LaunchWorld, opts: { restart: boolean }): Promise<{ url?: string; status?: string }> => {
    if (!games) throw new Error("game worlds are off on this server");
    const cur = games.view(world.partyId);
    if (opts.restart) {
      if (!live(cur) || cur?.gameSlug !== world.gameSlug) throw new Error("this world is not running");
      try {
        const v = await games.restart(world.partyId, "restore");
        return { url: v?.url, status: v?.status };
      } catch (e) {
        games.notice(world.partyId, `The world did not restart on the restored save (${(e as Error).message}). Join world to start it again.`);
        throw e;
      }
    }
    if (live(cur)) {
      if (cur?.gameSlug !== world.gameSlug) throw new Error(`another game (${cur?.gameSlug}) is running; the host can switch it from the lobby`);
      return { url: cur.url, status: cur.status };
    }
    const r = await games.start({ partyId: world.partyId, gameSlug: world.gameSlug, version: "main" });
    return { url: r.url, status: games.view(world.partyId)?.status };
  };
}
