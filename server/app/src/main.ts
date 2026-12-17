/** `npm start`: runs the party server with settings from the environment. */
import { dirname, join } from "node:path";
import { WorldStore, worldsRouter } from "../../worlds/src/index.ts";
import { loadConfig } from "./config.ts";
import { createPartyServer } from "./server.ts";

const config = loadConfig();
// T-24: game worlds (saves on the data volume next to the party database).
// The game host (T-22) passes `worlds` to its local adapter and adds the
// launcher that starts a game server on "Continue".
const worldsDir = process.env.WORLDS_DIR || join(dirname(config.databasePath), "worlds");
const worlds = new WorldStore({ dataDir: worldsDir });
const app = createPartyServer(config, {
  routes: (express, store) =>
    express.use(
      worldsRouter({
        store: worlds,
        auth: { isHost: (p, t) => store.isHostToken(p, t), isMember: (p, t) => store.memberForToken(p, t) !== undefined },
      }),
    ),
});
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
