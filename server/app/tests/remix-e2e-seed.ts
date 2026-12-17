/**
 * T-30 e2e seed: before the party server boots (app/web/playwright.party.config.ts),
 * a public game "crate-quest" made from games/smoke by "Ana" and "Ben", with a
 * GameSoul, tagged bp-v1 and published in the gallery (T-29's store, the same
 * table the publish page writes). The remix browser test starts from its
 * gallery page and presses Remix.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "../src/config.ts";
import { Store } from "../src/db.ts";
import { GameStore } from "../../gamestore/src/index.ts";
import { GalleryStore } from "../../gallery/src/index.ts";

const REPO = resolve(fileURLToPath(new URL("../../..", import.meta.url)));
const config = loadConfig();
const SLUG = "crate-quest";
const PITCH = "A puzzle game where you push crates onto plates to open the doors before the timer runs out";

const games = new GameStore({ root: config.gamesDir });
games.create(SLUG, { fromKit: join(REPO, "games/smoke"), kitName: "smoke" }, { credits: ["Ana", "Ben"] });
const soul = join(games.workspace(SLUG), ".buildparty", "GameSoul.md");
mkdirSync(dirname(soul), { recursive: true });
writeFileSync(
  soul,
  `# Crate Quest\n\n**Pitch:** ${PITCH}\n\n## Mechanics (three at most)\n\n1. Push crates\n2. Pressure plates open doors\n3. A timer per room\n\n## Build\n\n- **Genre:** Puzzle (push, plan, solve)\n`,
);
games.commit(SLUG, "The Director's GameSoul");
games.tag(SLUG, "bp-v1");

const store = new Store(config.databasePath);
new GalleryStore(store.sqlite as unknown as ConstructorParameters<typeof GalleryStore>[0]).publish({
  slug: SLUG,
  title: "Crate Quest",
  pitch: PITCH,
  tags: ["puzzle"],
  genre: "Puzzle",
  visibility: "public",
  contentLevel: "everyone",
  version: "bp-v1",
  commit: games.resolve(SLUG, "bp-v1"),
  recipe: {},
  publishedBy: "seed",
});
store.close();
console.log(`[remix-seed] published ${SLUG} bp-v1`);
