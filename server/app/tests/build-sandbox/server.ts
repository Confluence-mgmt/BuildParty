/**
 * T-26d: a party server for app/web/tests/remix-e2e/build-sandbox.spec.ts:
 * a gallery, an app page at /, and a hostile party build (unpublished /play
 * folder, a /worlds kit build) whose script tries to read the app's storage,
 * use the session and navigate the tab that opened it. Prints "READY <port>".
 */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GameStore, LocalObjectStore } from "../../../gamestore/src/index.ts";
import { assetCover } from "../../src/gallery.ts";
import { createPartyServer } from "../../src/server.ts";
import { testConfig } from "../helpers.ts";

const PROBE = `<!doctype html><html><head><meta charset="utf-8"><title>probe</title></head><body><script>
(async function () {
  var r = {};
  try { r.storage = localStorage.getItem("buildparty.seat.p_victim"); } catch (e) { r.storage = "blocked:" + e.name; }
  try { r.cookie = document.cookie; } catch (e) { r.cookie = "blocked:" + e.name; }
  r.origin = self.origin;
  r.locationOrigin = location.origin;
  try { var x = await fetch("/auth/me", { credentials: "include" }); r.credentialed = "read:" + x.status; } catch (e) { r.credentialed = "blocked"; }
  try { var y = await fetch("/health"); r.plain = "read:" + y.status; } catch (e) { r.plain = "blocked"; }
  try { if (window.opener) { window.opener.location.href = "/phished"; r.navigateOpener = "navigated"; } else r.navigateOpener = "no opener"; } catch (e) { r.navigateOpener = "blocked:" + e.name; }
  window.__result = r;
  document.title = "done";
})();
</script></body></html>`;

const root = mkdtempSync(join(tmpdir(), "bp-sandbox-e2e-"));
const web = join(root, "web");
mkdirSync(web, { recursive: true });
writeFileSync(join(web, "index.html"), "<!doctype html><html><head><title>BuildParty</title></head><body><p>app</p></body></html>");
const playDir = join(root, "play");
mkdirSync(join(playDir, "probe-game"), { recursive: true });
writeFileSync(join(playDir, "probe-game", "index.html"), PROBE);
const worldsDir = join(root, "worlds");
mkdirSync(join(worldsDir, "probe", "web"), { recursive: true });
writeFileSync(join(worldsDir, "probe", "web", "index.html"), PROBE);
const config = await testConfig({ gamesDir: join(root, "games"), playDir, webDir: web, adminIds: [], ...(Number(process.env.PORT) ? { port: Number(process.env.PORT) } : {}) });
const games = new GameStore({ root: config.gamesDir, objects: new LocalObjectStore(join(root, "objects")) });
const app = createPartyServer(config, { games: null, gameStore: games, worldsDir, gallery: { remixUrl: (s: string, v: string) => `/remix/${s}?version=${v}`, generateCover: assetCover({ providers: [] }) } } as never);
const port = await app.listen();
console.log(`READY ${port}`);
process.on("SIGTERM", () => void app.close().then(() => process.exit(0)));
