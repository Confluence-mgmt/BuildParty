/** `npm start`: runs the party server with settings from the environment. */
import { dirname, join } from "node:path";
import { WorldStore, worldsRouter } from "../../worlds/src/index.ts";
import { loadConfig } from "./config.ts";
import { createPartyServer } from "./server.ts";
import { createGameManagerFromEnv, worldLauncher } from "./game.ts";
import { partyAgents } from "./agents.ts";

const config = loadConfig();
// The real agents (T-15): buddies, Director, realize together, the dry build to a play link.
// T-24: game worlds (saves on the data volume next to the party database).
// T-22: one game server per party; its local adapter saves through `worlds`,
// and the launcher starts a server on "Continue" and restarts it on "Restore".
const worldsDir = process.env.WORLDS_DIR || join(dirname(config.databasePath), "worlds");
const worlds = new WorldStore({ dataDir: worldsDir });
const { manager: games, summary } = createGameManagerFromEnv(process.env, { worlds });
console.log(`[buildparty] ${summary}`);
const app = createPartyServer(config, {
  games,
  agents: (store) => partyAgents({ config, store }),
  // T-27 My games: last played = the newest world of the party (T-24).
  lastPlayed: (partyId) => worlds.listWorlds(partyId)[0]?.lastPlayedAt,
  routes: (express, store) =>
    express.use(
      worldsRouter({
        store: worlds,
        auth: { isHost: (p, t) => store.isHostToken(p, t), isMember: (p, t) => store.memberForToken(p, t) !== undefined },
        launcher: worldLauncher(games),
      }),
    ),
});
console.log(`[buildparty] agents: models ${config.models}, games in ${config.gamesDir}, builds at /play from ${config.playDir}`);
const port = await app.listen();
console.log(`[buildparty] party server on ${config.host}:${port} (db ${config.databasePath})`);

let stopping = false;
for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, () => {
    if (stopping) return;
    stopping = true;
    console.log(`[buildparty] ${sig}: shutting down`);
    app.close().then(
      () => {
        worlds.close();
        process.exit(0);
      },
      (e) => {
        console.error(e);
        process.exit(1);
      },
    );
  });
}
