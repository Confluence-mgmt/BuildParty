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
