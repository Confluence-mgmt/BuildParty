/** `npm start`: runs the party server with settings from the environment. */
import { loadConfig } from "./config.ts";
import { createPartyServer } from "./server.ts";

const config = loadConfig();
const app = createPartyServer(config);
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
