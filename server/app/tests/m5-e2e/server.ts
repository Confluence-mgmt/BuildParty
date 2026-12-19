/**
 * T-46 M5 e2e: the party server exactly as `npm start` (and the Docker
 * image's entrypoint) wires it: src/boot.ts with fake models ($0), the game
 * store, gallery, desktop downloads (real Godot when GODOT and the desktop
 * templates are here), observability, the T-41 guard and backups. One
 * test-only hook: SIGUSR2 throws an error outside any request (an injected
 * crash), which the ErrorReporter must send to SENTRY_DSN (the spec's mock
 * Sentry). The throw is caught by a last-resort handler here so the run
 * goes on; production has no such handler (the process crashes and
 * restarts), and reporting happens before either.
 */
import { startApp } from "../../src/boot.ts";

process.on("uncaughtException", (e) => console.log(`[m5-e2e] injected error caught after reporting: ${e.message}`));
process.on("SIGUSR2", () => {
  setImmediate(() => {
    // A token and an email in the message: the report must arrive redacted.
    throw new Error("m5-e2e injected crash token=sk-ant-api03-PLANTEDSECRET0000000000 for ana@example.com");
  });
});

const app = await startApp();
console.log(`[m5-e2e] party server up on ${app.port}`);
