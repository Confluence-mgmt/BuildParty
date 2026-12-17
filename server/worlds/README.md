# Worlds: persistent game worlds (T-24)

Every party's game worlds, saved and kept, so friends can come back tomorrow.
The game server (`games/_shared/persist/`, the `Persist` autoload) decides
when to save; this package keeps the files, picks what the next start loads,
keeps backups and serves "Continue a world". Decision:
`docs/decisions/0024-persistent-worlds.md`.

## Pieces

| File | Does |
|---|---|
| `src/store.ts` | `WorldStore`: one world per (party, game); SQLite index through Drizzle, save files on disk; ingest, keep the last 10, launch candidates, host restore, thumbnails |
| `src/session.ts` | `WorldSession`: the hook a game host uses around one game server process |
| `src/routes.ts` | `worldsRouter`: HTTP routes for the party flow |
| `src/save.ts` | The save envelope check, and Godot `from_native` encode and decode (tests, tools) |
| `src/db.ts` | Tables `worlds` and `saves` |

Data layout (under `WORLDS_DIR`, default `<dir of DATABASE_PATH>/worlds`,
so it lands on the data volume):

```text
worlds.db
worlds/<worldId>/saves/<saveId>.json     the kept saves
worlds/<worldId>/live/out-<gen>/         the running server writes here (gen: bumped by a restore)
worlds/<worldId>/live/load/              candidates for the next start, 00.json = newest
worlds/<worldId>/thumb.png               last screenshot
```

## Hook for the game host (T-22)

```ts
const session = worlds.session(partyId, gameSlug, { gameVersion: buildId });
const child = spawn(godot, ["--headless", "--path", gameDir, "--",
  "--server", `--port=${port}`, `--token=${token}`, ...session.args()]);
session.attach(child);            // collects saves every 2 s and when it exits
session.on("notice", (text) => board.notice(text));   // fallback or migration
// stopping (idle, shutdown, redeploy):
await session.stop(child);        // asks the game to save and quit, kills after 5 s
// host pressed Restore: the router calls your launcher with { restart: true }.
// Restart = await oldSession.stop(child), then a NEW worlds.session(...) and spawn.
```

A restore bumps the world's launch generation. Each launch writes into its
own `live/out-<gen>/`, so whatever a server from before the restore still
writes (its autosaves, its stop save) is dropped instead of burying the
restored save. Collecting never throws out of the timer: errors go to the
session's `failed` event (or the log).

`session` first collects anything a crashed run left in `live/out/`, then
lays out every kept save as a candidate, newest first. The game loads the
first one that works: an older state shape is migrated, and a save it cannot
read (for example from a newer build) is skipped for the last compatible one.
The game's `loaded.json` becomes the world's notice.

Version binding: every save records `game_version` (the build id or git tag
the host passes) and `state_version` (the game's `WorldState.STATE_VERSION`).

## Routes

Mounted by `server/app/src/main.ts` (`createPartyServer(..., { routes })`).
Every route needs `Authorization: Bearer <host or member token>` of the party.

| Route | Does |
|---|---|
| `GET /parties/:id/worlds` | The party's games, last played first: last played time, latest save (time, version), notice, thumbnail flag |
| `GET /parties/:id/worlds/:worldId/saves` | Backups, newest first, and `canRestore` (host) |
| `GET /parties/:id/worlds/:worldId/thumbnail.png` | Last screenshot |
| `PUT /parties/:id/worlds/:worldId/thumbnail` | `image/png`, at most 512 KiB |
| `POST /parties/:id/worlds/:worldId/continue` | Start the game server on the latest save (503 until a launcher is wired) |
| `POST /parties/:id/worlds/:worldId/restore` | Host only, `{saveId}`: a copy of that save becomes the latest; a running world restarts on it |

The web client shows them as "Continue a world" in the Party panel
(`app/web/party/src/components/ContinueWorlds.tsx`), hidden until the party
has a world.

## Tests

`make worlds-test`: typecheck, unit tests (store, routes, session with a fake
game) and `test:godot` on a scratch copy of `games/mp-smoke` with real Godot
(installed when `CI=true` or `BP_GODOT_TESTS=1`, or set `GODOT`):

- round trip: stop saves the exact world, the next start loads it;
- the last player leaving saves;
- `kill -9` mid-session restores within one autosave interval;
- a state-1 save is migrated to state 2;
- a newer save the game can't read falls back to the last compatible one, with a notice;
- the host restores an old save and the game starts on it, also while the
  world runs (the old server's later saves are dropped).

`server/app/tests/worlds.test.ts` checks the routes on the real party server
with real party tokens.
