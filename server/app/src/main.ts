/** `npm start`: runs the party server with settings from the environment. */
import { loadConfig } from "./config.ts";
import { createPartyServer } from "./server.ts";
import { partyAgents } from "./agents.ts";

const config = loadConfig();
// The real agents (T-15): buddies, Director, realize together, the dry build to a play link.
const app = createPartyServer(config, { agents: (store) => partyAgents({ config, store }) });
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
      () => process.exit(0),
      (e) => {
        console.error(e);
        process.exit(1);
      },
    );
  });
}
