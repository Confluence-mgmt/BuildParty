/**
 * T-46 M5 e2e seed, run once before the party server's first boot (as T-29's
 * gallery seed): the Godot group's party, hosted by "Ana", with a store game
 * made from the multiplayer platformer kit, one playtest version (bp-v1) and
 * its party build. The build is a small stand-in page: the gallery serves
 * it; the desktop downloads are real Godot exports of the tagged commit
 * (server/app/src/desktop.ts), which is what this e2e checks.
 * The Roblox group's game too: a second party of Ana's with "Sky Steps", made
 * from the Roblox obby kit (plan engine roblox, kit obby), one version
 * (bp-v1), for the gallery's engine label and a remix that keeps Roblox.
 * Writes { partyId, hostToken, slug, roblox: { partyId, hostToken, slug } } to $M5_SEED.
 */
import { cpSync, mkdirSync, writeFileSync } from "node:fs";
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
const madeRoblox = Party.create(store, { hostName: "Ana" }, config.snapshotEvery);
if ("error" in madeRoblox) throw new Error(madeRoblox.error.message);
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

// The Roblox group's game: the obby kit's Rojo project, as T-38's realize leaves it.
const ROBLOX_SLUG = "sky-steps";
// A Rojo project, not a Godot one: copied into the workspace and adopted (as T-38's realize leaves it).
const rws = join(config.gamesDir, ROBLOX_SLUG);
cpSync(join(REPO, "games/_roblox/obby"), rws, { recursive: true });
games.adopt(ROBLOX_SLUG, rws, { credits: ["Ana", "Ben"] });
games.addParty(ROBLOX_SLUG, madeRoblox.party.id);
const putR = (f: string, body: string) => {
  mkdirSync(dirname(join(rws, f)), { recursive: true });
  writeFileSync(join(rws, f), body);
};
putR(
  ".buildparty/GameSoul.md",
  "# Sky Steps\n\n**Pitch:** Hop up a staircase of floating sky islands and beat your best time to the top.\n\n**Core loop (30s):** jump, land on the next island, touch the checkpoint\n\n## Build\n\n- **Engine:** roblox\n- **Genre:** Platformer\n- **Kit:** `obby`\n- **Players:** 1 to 8\n",
);
putR(
  ".buildparty/plan.json",
  JSON.stringify({
    version: 1,
    revision: 1,
    engine: "roblox",
    kit: { slug: "obby" },
    lanes: [
      { id: "gameplay", name: "Gameplay", focus: "checkpoints and the timer", ownerId: madeRoblox.hostMemberId },
      { id: "world", name: "World", focus: "the sky islands", ownerId: "director" },
    ],
    tasks: [
      { id: "t1", laneId: "gameplay", title: "Checkpoints count in order", acceptance: ["test: Checkpoints.spec.luau"] },
      { id: "t2", laneId: "world", title: "Twelve sky islands", acceptance: ["test: BPIds.spec.luau"] },
    ],
  }),
);
games.commit(ROBLOX_SLUG, "Sky islands and checkpoints");
games.tag(ROBLOX_SLUG, "bp-v1");
// Its party build for that version: for Roblox, T-38's download page (a stand-in here; the real .rbxl is the `roblox` job's).
mkdirSync(join(config.playDir, `${ROBLOX_SLUG}--v1`), { recursive: true });
writeFileSync(
  join(config.playDir, `${ROBLOX_SLUG}--v1`, "index.html"),
  `<!doctype html><html><head><meta charset="utf-8"><title>Sky Steps</title></head>
<body><h1>Sky Steps</h1><p>A Roblox game: download the .rbxl and open it in Roblox Studio.</p></body></html>`,
);

mkdirSync(dirname(out), { recursive: true });
writeFileSync(
  out,
  JSON.stringify({
    partyId: made.party.id, hostToken: made.hostToken, slug: SLUG,
    roblox: { partyId: madeRoblox.party.id, hostToken: madeRoblox.hostToken, slug: ROBLOX_SLUG },
  }),
);
console.log(`[m5-seed] party ${made.party.id} with game ${SLUG} bp-v1; party ${madeRoblox.party.id} with Roblox game ${ROBLOX_SLUG} bp-v1`);
