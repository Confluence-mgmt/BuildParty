/**
 * Seeds one published game for the remix browser test (T-30):
 *   node --import tsx bin/seed-demo.ts <gamesDir> [<kitDir>]
 * A game "crate-quest" made from a kit (default games/smoke), with a
 * GameSoul, tagged bp-v1 and published (public) in the file stand-in.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { GameStore } from "../../gamestore/src/index.ts";
import { FilePublications } from "../src/index.ts";

const [gamesDir, kitArg] = process.argv.slice(2);
if (!gamesDir) throw new Error("usage: seed-demo.ts <gamesDir> [<kitDir>]");
const repo = resolve(fileURLToPath(new URL("../../..", import.meta.url)));
const kit = kitArg ?? join(repo, "games/smoke");
const games = new GameStore({ root: gamesDir });
const id = "crate-quest";
if (!games.exists(id)) {
  games.create(id, { fromKit: kit, kitName: "smoke" }, { credits: ["Ana", "Ben"] });
  const f = join(games.workspace(id), ".buildparty", "GameSoul.md");
  mkdirSync(dirname(f), { recursive: true });
  writeFileSync(
    f,
    "# Crate Quest\n\n**Pitch:** A puzzle game where you push crates onto plates to open the doors before the timer runs out\n\n## Mechanics (three at most)\n\n1. Push crates\n2. Pressure plates open doors\n3. A timer per room\n\n## Build\n\n- **Genre:** Puzzle (push, plan, solve)\n",
  );
  games.commit(id, "The Director's GameSoul");
  games.tag(id, "bp-v1");
  new FilePublications(gamesDir).publish(id, { version: "bp-v1", title: "Crate Quest", visibility: "public" });
}
console.log(JSON.stringify({ seeded: id, gamesDir }));
