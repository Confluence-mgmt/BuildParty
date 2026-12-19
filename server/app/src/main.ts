/** `npm start`: runs the party server with settings from the environment (src/boot.ts). */
import { BootRefused, startApp } from "./boot.ts";

try {
  await startApp();
} catch (e) {
  // T-44: a failed migration (or any boot error) exits 1 with one plain line; nothing listens.
  console.error(e instanceof BootRefused ? `[buildparty] ${e.message}` : e);
  process.exit(1);
}
