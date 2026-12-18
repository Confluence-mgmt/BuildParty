# Arena kit (Roblox, T-36)

An original free-for-all arena for one Roblox server: a round state
machine (waiting, countdown, fighting, results), a starter melee weapon,
kills and assists, a winner per round, and career stats saved per player.
Feature page: [docs/features/roblox-kits.md](../../../docs/features/roblox-kits.md).

## What is in it

| File | What it does |
|---|---|
| `src/shared/Config.luau` | Round timings, kill target, points, weapon numbers, layout |
| `src/shared/Round.luau` | The round state machine (pure) |
| `src/shared/Score.luau` | Kills, assists, deaths, points, ranking, winner (pure) |
| `src/shared/Combat.luau` | Cooldown, range, damage, assist window (pure) |
| `src/shared/Weapon.luau` | Builds the Bonk tool with `BPId` attributes |
| `src/shared/Arena.luau` | Builds floor, lobby and spawn pads with `BPId` attributes |
| `src/shared/Save.luau`, `MemoryStore.luau` | Saving behind one interface; the in-memory store for specs and Studio |
| `src/shared/Sessions.luau` | One live session per user: a quick rejoin waits for the old session's leave to save (T-35b; same file in every kit) |
| `src/server/Game.luau` | Server logic with its services passed in (save, clock, arena, teleport) |
| `src/server/Main.server.luau` | Wires Game to Players, characters, the Bonk tool and the round loop |
| `src/client/Hud.client.luau` | HUD: phase, round number, winner |
| `tests/*.spec.luau` | Lune specs (`tools/roblox/check.sh games/_roblox/arena`) |

## Round rules

waiting → countdown when `MIN_PLAYERS` are in; countdown → waiting if they
drop below; countdown → fighting when it ends; fighting → results on the
time limit, the kill target or too few players (free-for-all: fewer than
`MIN_PLAYERS` in the server); results → waiting. Only
mid-round knockouts score. A Bonk swing hits the nearest living player within range. The last hitter within 10 s gets the kill, the
other recent hitters an assist. Ranking: points (kill 100, assist 50), then
fewer deaths, then name.

## Stable ids (for call-outs)

`Arena` folder `arena.root` (attributes `Phase`, `Round`, `EndsAt`,
`Winner`, `Reason`); `Floor` `arena.floor`; `Lobby` `arena.lobby`;
`Spawn<i>` `arena.spawn.<i>`; the tool `arena.weapon.bonk` (handle `arena.weapon.bonk.handle`); the HUD label
`arena.hud.round`. Saved data (version 1): `{ wins, kills, rounds }`.

## Where to add features

- Teams: add a team field to `Score.Entry` and a "one side left" reason
  to `Round.step`; spec both.
- New weapons: another builder like `Weapon.luau`, wired in `Main.server.luau`, whose swing goes through
  `Game.hit` (so cooldown, range and scoring stay in one place).
- PvE waves: a spawner module that knocks out NPCs through the same
  `Score.knockout` with an NPC id.
- Tune timings and points in `Config.luau` only.

## Limits

- Hits are checked on the server by distance only (no facing or line of
  sight). The weapon has no animation or sound.
- Free-for-all only; teams are a feature to add.
- No Roblox headless run: the tool and character wiring are checked by
  luau-lsp and the build, not run in specs. Publishing is T-37.
