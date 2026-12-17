/**
 * T-29 e2e seed: before the party server boots (app/web/playwright.party.config.ts),
 * a party hosted by "Ana" with a store game that has a playtest version and
 * its party build, the way T-16 leaves them. Writes what the browser test
 * needs (party id, host token) to $GALLERY_SEED.
 *
 * The build is a small stand-in page (a canvas and a line of text): party-e2e
 * runs without Godot. The real Godot web export under the gallery sandbox is
 * checked by hand (see docs/decisions/0029-gallery.md).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "../src/config.ts";
import { Store } from "../src/db.ts";
import { Party } from "../src/party.ts";
import { assetCover } from "../src/gallery.ts";
import { GameStore, objectStoreFromEnv } from "../../gamestore/src/index.ts";

const REPO = resolve(fileURLToPath(new URL("../../..", import.meta.url)));
const config = loadConfig();
const SLUG = "lantern-league";

const store = new Store(config.databasePath);
const made = Party.create(store, { hostName: "Ana" }, config.snapshotEvery);
if ("error" in made) throw new Error(made.error.message);
store.close();

const games = new GameStore({ root: config.gamesDir, objects: objectStoreFromEnv({}, join(dirname(config.databasePath), "objects")) });
games.create(SLUG, { fromKit: join(REPO, "games/smoke"), kitName: "smoke" }, { credits: ["Ana", "Ben"] });
games.addParty(SLUG, made.party.id);
const ws = games.workspace(SLUG);
const put = (f: string, body: string | Buffer) => {
  mkdirSync(dirname(join(ws, f)), { recursive: true });
  writeFileSync(join(ws, f), body);
};
put(
  ".buildparty/GameSoul.md",
  "# Lantern League\n\n**Pitch:** Carry your lantern through the dark maze and light the way for your friends.\n\n**Core loop (30s):** run, light a post, dodge a moth\n\n## Build\n\n- **Genre:** Maze\n- **Kit:** `smoke`\n- **Players:** 1 to 4\n",
);
const style = "# Style bible\n\n## Palette\n\n- #14141c night\n- #ffc93c lantern\n- #8ab4ff moon\n\n## Do\n\n- warm light pools on cold blue\n";
put(".buildparty/style-bible.md", style);
put(
  ".buildparty/plan.json",
  JSON.stringify({
    version: 1,
    revision: 1,
    lanes: [
      { id: "l1", name: "Maze", focus: "rooms and lantern posts", ownerId: made.hostMemberId },
      { id: "l2", name: "Moths", focus: "enemies", ownerId: "director" },
    ],
    tasks: [
      { id: "t1", laneId: "l1", title: "Lantern posts light up when touched", acceptance: ["a touched post glows"] },
      { id: "t2", laneId: "l2", title: "Moths chase the nearest light", acceptance: ["a moth turns toward a lit post"] },
    ],
  }),
);
put(
  ".buildparty/assets.json",
  JSON.stringify({ version: 1, assets: [{ id: "a1", kind: "sprite", file: "assets/generated/lantern.png", provider: "placeholder", model: "shapes", license: "CC0 (made by BuildParty)", prompt: "a brass lantern" }] }),
);
put(".buildparty/chat.json", '{"messages":["PLANTED-CHAT-never-public"]}');
put(".buildparty/style-frames/frame-1.png", await assetCover({ providers: [] })({ gameId: SLUG, title: "Lantern League", pitch: "lanterns in a dark maze", styleBible: style }));
games.commit(SLUG, "Lantern posts and moths");
games.tag(SLUG, "bp-v1");

// The party build T-16 froze for that version (<playDir>/<slug>--v1/).
mkdirSync(join(config.playDir, `${SLUG}--v1`), { recursive: true });
writeFileSync(
  join(config.playDir, `${SLUG}--v1`, "index.html"),
  `<!doctype html><html><head><meta charset="utf-8"><title>Lantern League</title>
<style>html,body{margin:0;height:100%;background:#14141c;color:#ffc93c;font:16px system-ui}canvas{display:block;width:100%;height:100%}#who{position:fixed;left:12px;top:8px;margin:0}</style></head>
<body><p id="who">Lantern League is running</p><canvas id="c" width="800" height="450"></canvas>
<script>
const c = document.getElementById("c"), g = c.getContext("2d");
g.fillStyle = "#14141c"; g.fillRect(0, 0, 800, 450);
for (let i = 0; i < 9; i++) { const x = 60 + i * 85, y = 120 + (i % 3) * 110; const r = g.createRadialGradient(x, y, 4, x, y, 70); r.addColorStop(0, "#ffc93c"); r.addColorStop(1, "rgba(20,20,28,0)"); g.fillStyle = r; g.beginPath(); g.arc(x, y, 70, 0, 7); g.fill(); }
let ok = "unknown"; try { localStorage.getItem("x"); ok = "site storage reachable"; } catch (e) { ok = "sandboxed"; }
document.getElementById("who").dataset.storage = ok;
</script></body></html>`,
);

const out = process.env.GALLERY_SEED;
if (out) {
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify({ partyId: made.party.id, hostToken: made.hostToken, slug: SLUG }));
}
console.log(`[gallery-seed] party ${made.party.id} with game ${SLUG} bp-v1`);
