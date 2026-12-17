# Persistence

## What it does

Worlds keep going between sessions. The game saves while players are in, on
the last leave and on a stop; a party can "Continue a world", and the host can
restore an older save. Games themselves are versioned git repos.

## How it works

- In the game: `Persist` autoload `games/_shared/persist/` (versioned JSON,
  `STATE_VERSION` plus `migrate_state()`, load the newest save that works,
  never save before loading). Kits key players by member id
  (`games/_shared/kit/player_roster.gd`).
- Saves: `server/worlds/src/` (`WorldStore`: SQLite plus files on the data
  volume, last 10 per world, host-only restore; `WorldSession`: collect every
  2 s and on exit; routes in `routes.ts`).
- Games: `server/gamestore/` (`GameStore`: a bare git repo per game with its
  workspace, commit, tag, versions, export zip; `ObjectStore` local or R2,
  R2 off without its keys).
- Decisions: [0024](../decisions/0024-persistent-worlds.md),
  [0024b](../decisions/0024b-kit-saves-by-member.md),
  [0028](../decisions/0028-game-store.md).

## How to test it

- `make worlds-test` (real servers killed with `kill -9` and restored),
  `make gamestore-test` (exports import headless in Godot with 0 errors).

## Limits

- One data volume; R2 object storage is off until its keys exist.

## Borrowed from

Godot typed `from_native` serialisation; git for game history.
