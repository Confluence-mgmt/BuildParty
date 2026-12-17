# server/gamestore (T-28)

Every user game is its own git repo on the data volume; versions are tags;
web builds go to an object store; any version exports as a clean Godot
project. Decision: `docs/decisions/0028-game-store.md`.

```ts
import { GameStore, objectStoreFromEnv, exportGame } from "../gamestore/src/index.ts";
const games = new GameStore({ root: "/data/games", objects: objectStoreFromEnv(process.env, "/data/objects") });
games.create("crate-quest", { fromKit: "games/_kits/platformer", kitName: "mp-platformer" }, { credits: ["Ana"] });
const dir = games.workspace("crate-quest"); // edit here (harness, merge queue, live reload)
games.commit("crate-quest", "P-01: Make the kit yours");
games.tag("crate-quest", "bp-v1");
games.read("crate-quest", "project.godot", "bp-v1");
games.listVersions("crate-quest");
await games.saveBuild("crate-quest", "bp-v1", "build/web");
const { zip, filename } = exportGame(games, "crate-quest", "bp-v1");
games.delete("crate-quest"); // soft: moved to .trash/
```

- `create(id, {fromKit} | {fromTag})`, `adopt(id, folder)` (in place, history
  kept), `importRef` (migration), `workspace`, `commit`, `tag`,
  `listVersions`, `resolve`, `read`, `files`, `checkout(id, version)`,
  `delete`, `trash`, `credit`, `addParty`, `saveBuild`, `buildFiles`,
  `buildFile`.
- `storeProjects(store)`: the game host's resolver (a party game runs from
  its workspace or a version checkout once imported).
- Party server: `GET /games/:id/export?version=&party=` with the party's
  host or member token (`server/app/src/export.ts`).

CLI (`bin/gamestore.mjs`):

```sh
gamestore migrate --store data/games --repo . [--ref refs/remotes/origin/studio/x-123] [--dry-run]
gamestore adopt   --store data/games
gamestore list    --store data/games
gamestore export  --store data/games --id crate-doors-4 --version bp-v1 --out game.zip
```

Tests: `make gamestore-test` (unit tests, then the Godot import of exported
zips with `GODOT` set).
