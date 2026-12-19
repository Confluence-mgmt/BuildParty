/**
 * T-46 M5 e2e seed, run once before the party server's first boot (as T-29's
 * gallery seed): the Godot group's party, hosted by "Ana", with a store game
 * made from the multiplayer platformer kit, one playtest version (bp-v1) and
 * its party build. The build is a small stand-in page: the gallery serves
 * it; the desktop downloads are real Godot exports of the tagged commit
 * (server/app/src/desktop.ts), which is what this e2e checks.
 * Writes { partyId, hostToken, slug } to $M5_SEED.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "../../src/config.ts";
import { Store } from "../../src/db.ts";
import { Party } from "../../src/party.ts";
import { GameStore, objectStoreFromEnv } from "../../../gamestore/src/index.ts";

const REPO = resolve(fileURLToPath(new URL("../../../..", import.meta.url)));
const out = process.env.M5_SEED;
if (!out) throw new Error("M5_SEED is not set");
const config = loadConfig();
const SLUG = "rooftop-relay";

const store = new Store(config.databasePath);
const made = Party.create(store, { hostName: "Ana" }, config.snapshotEvery);
if ("error" in made) throw new Error(made.error.message);
store.close();

const games = new GameStore({ root: config.gamesDir, objects: objectStoreFromEnv({}, join(dirname(config.databasePath), "objects")) });
games.create(SLUG, { fromKit: join(REPO, "games/_kits/platformer"), kitName: "platformer" }, { credits: ["Ana", "Ben"] });
games.addParty(SLUG, made.party.id);
const ws = games.workspace(SLUG);
const put = (f: string, body: string) => {
  mkdirSync(dirname(join(ws, f)), { recursive: true });
  writeFileSync(join(ws, f), body);
};
put(
  ".buildparty/GameSoul.md",
  "# Rooftop Relay\n\n**Pitch:** Pass the glowing baton across the rooftops before the sun comes up.\n\n**Core loop (30s):** run, jump a gap, hand off the baton\n\n## Build\n\n- **Engine:** godot\n- **Genre:** Platformer\n- **Kit:** `platformer`\n- **Players:** 1 to 4\n",
);
put(
  ".buildparty/plan.json",
  JSON.stringify({
    version: 1,
    revision: 1,
    engine: "godot",
    lanes: [
      { id: "l1", name: "Rooftops", focus: "gaps and ledges", ownerId: made.hostMemberId },
      { id: "l2", name: "Baton", focus: "hand-offs", ownerId: "director" },
    ],
    tasks: [
      { id: "t1", laneId: "l1", title: "Three rooftops with gaps", acceptance: ["a player can jump every gap"] },
      { id: "t2", laneId: "l2", title: "The baton passes on touch", acceptance: ["touching a friend hands it over"] },
    ],
  }),
);
games.commit(SLUG, "Rooftops and a baton");
games.tag(SLUG, "bp-v1");

// The party build T-16 froze for that version (<playDir>/<slug>--v1/).
mkdirSync(join(config.playDir, `${SLUG}--v1`), { recursive: true });
writeFileSync(
  join(config.playDir, `${SLUG}--v1`, "index.html"),
  `<!doctype html><html><head><meta charset="utf-8"><title>Rooftop Relay</title>
<style>html,body{margin:0;height:100%;background:#1b1f3b;color:#ffd166;font:16px system-ui}#who{position:fixed;left:12px;top:8px;margin:0}</style></head>
<body><p id="who">Rooftop Relay is running</p></body></html>`,
);

mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify({ partyId: made.party.id, hostToken: made.hostToken, slug: SLUG }));
console.log(`[m5-seed] party ${made.party.id} with game ${SLUG} bp-v1`);
