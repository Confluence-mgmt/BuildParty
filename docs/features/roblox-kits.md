# Roblox starter kits

## What it does

A group that builds for Roblox starts from one of three original,
multiplayer starter places instead of an empty project (T-36):

| Kit | Folder | Loop |
|---|---|---|
| Obby | `games/_roblox/obby/` | Checkpoints in order, a timer from start pad to finish, best times, respawn at the last checkpoint |
| Arena | `games/_roblox/arena/` | Rounds (waiting, countdown, fighting, results), a starter melee weapon, kills and assists, a round winner |
| Tycoon | `games/_roblox/tycoon/` | A plot per player, income per tick, items bought in order, rebirths |

Each kit is a Rojo project that passes the whole Roblox toolchain (Selene,
StyLua, luau-lsp, Lune specs, `rojo build` to `.rbxl`) in the `roblox` CI
job. `RobloxAdapter.kits()` lists them (labelled, `multiplayer: true`) next
to the smoke place, and `newGame("obby", dir)` copies one into a game.
Each folder has a `KIT.md`: what is in it, stable ids, where agents add
features, limits.

## How it works

- **Logic in ModuleScripts, pure where possible.** The rules
  (`Progress`, `Times`; `Round`, `Score`, `Combat`; `Economy`, `Plots`)
  use no Roblox API, so specs call them directly.
- **Server logic with its services passed in.** Each kit's
  `src/server/Game.luau` takes `save`, `clock` and what it touches
  (`arena` folder and `teleport`, `plots` folder). Specs drive it with a
  fake clock, mock `Player` instances and the in-memory store;
  `Main.server.luau` only wires the real services (Players, Touched,
  DataStoreService, loops). The T-35 mock layer did not need to grow.
- **Saving behind one module.** `src/shared/Save.luau` is the same file in
  every kit (a test in `server/engines/roblox/adapter.test.ts` fails if they
  drift). Records are `{ v = version, data }`. Load retries with back-off;
  if it still fails, the player plays on defaults and their save is refused
  for the session, so a failed load never overwrites stored data. A record
  from a newer version, or one that is not a record, is never written over.
  Older records go through `migrate` (the tycoon's v1 `money` to v2 `cash`
  is the worked example) and missing fields come from the defaults. Saves
  use `UpdateAsync` and cancel when a newer version is already stored.
  `MemoryStore.luau` is the fake store for specs (with `failNext(n)`) and
  the fallback in Studio when API access is off.
- **Joining waits on the save load.** A player who leaves during the load
  is dropped when it returns (no ghost player, plot or round count); each
  `Game.spec` drives this with a store whose `GetAsync` calls `leave`.
- **One live session per user (T-35b).** Roblox can hand a server a new
  `Player` for a user whose old one has not finished leaving (a quick
  rejoin). Every kit's `join` goes through `src/shared/Sessions.luau` (the
  same file in every kit, like `Save`): the user's first session starts at
  once; a later one waits, with no data, plot or board entry, until the old
  session's `leave` has saved and released, then loads that final save. A
  waiting rejoin that leaves first is dropped and never loads. So a rejoin
  never reads a stale record or writes over the final save, and the tycoon
  plot and arena board entry (keyed by UserId) are never shared. Specs:
  overlap and late-final-save rejoins in every kit check the stored values
  (cash 500, wins, best time), plus `tests/Sessions.spec.luau`. The tycoon
  calls an optional `joined(player)` when a held join completes, so
  `Main.server.luau` still moves the character onto the plot.
- **Tycoon plots free up (T-35b).** A player who joins when every plot is
  taken waits in line; when a plot frees up, the player who has waited
  longest gets it (and `joined` moves their character there).
- **Autosaves.** The tycoon saves every 60 s, the arena after every round,
  the obby every 60 s (T-35b), and all three on leave and `BindToClose`.
- **Respawns.** `Main.server.luau` connects `CharacterAdded` and handles
  an existing character before the (yielding) join, so each character is
  wired exactly once, and moves a character only once it has a
  `HumanoidRootPart` and is in the workspace, so Roblox's own spawn does
  not overwrite it.
- **Stable ids for call-outs.** Every key instance has a stable name and a
  `BPId` attribute (`obby.checkpoint.3`, `arena.spawn.2`,
  `tycoon.plot.1.button.dropper1`, the HUD labels). Specs check the ids
  are unique. The lists are in each `KIT.md`; the call-out picker can map
  them later (T-38).
- **Clients read attributes.** HUD LocalScripts read player attributes
  (obby, tycoon) or the `Arena` folder's attributes; specs run them on the
  mock DataModel and change the attributes.
- Decision: [0036](../decisions/0036-roblox-kits.md).

## How to test it

```sh
tools/roblox/check.sh games/_roblox/obby      # one kit: project, lint, format, analyze, test, build
make roblox-test                              # every place + adapter tests (CI job `roblox`)
```

Specs per kit: obby 44 (checkpoint order, timer, best times, leaderboard,
course ids, jump reach, game and save flow, rejoins, HUD), arena 50 (round state machine, score
and ranking, combat rules, layout and tool ids, game flow with kills, assists, winner,
saves, rejoins, HUD), tycoon 42 (economy, plots, plot instances, game flow with
saves, migration, rebirth, rejoins, plot hand-over, a broken join, full server, HUD); each count includes the 9
shared `Save` specs and the 7 shared `Sessions` specs.

## Limits

- No headless Roblox: the `Main.server.luau` wiring (Touched, tools,
  characters, loops) is type-checked and built, not run in specs.
- Hits in the arena are distance checks on the server, one target per
  swing (the nearest); no teams yet. The
  "one side left" end is free-for-all: the round ends when fewer than
  `MIN_PLAYERS` are in the server, not when one player is alive.
- The obby's jumps must stay within `Config.MAX_GAP` (6 studs edge to
  edge) and `Config.MAX_RISE` (2 studs) for default Roblox movement; a
  spec checks every pair of stages.
- Obby and arena leaderboards cover one server (no OrderedDataStore).
- Tycoon income is per tick, not physical ore drops; a 7th player waits
  for a free plot (earning nothing until then).
- One session per user holds within one server only. There is no
  cross-server session lock (ProfileStore-style): two servers holding the
  same player at once can each save. Roblox moves a player between servers
  rarely; a lock in `Save` is a follow-up if games need it.
- Picking a kit in the group flow is T-38; agent prompts and publishing
  are T-37.

## Borrowed from

- Saving: the Roblox Creator docs on data stores
  ([Roblox data stores](https://create.roblox.com/docs/cloud-services/data-stores): `UpdateAsync`
  over `SetAsync`, retries, versioned data) and the "never save over data
  you failed to load" rule of ProfileStore (MIT,
  [ProfileStore on GitHub](https://github.com/MadStudioRoblox/ProfileStore)) and DataStore2.
  Written fresh, no code copied.
- `leaderstats` folders with `IntValue`/`StringValue` children: the
  standard Roblox in-experience leaderboard
  ([Roblox leaderboards](https://create.roblox.com/docs/players/leaderboards)).
- The genres (obby, round-based arena, tycoon) are Roblox's most common
  starter loops; the layouts, numbers and code are original.
- One live session per user: the session-lock idea of ProfileStore (MIT,
  link above), reduced to one server: a new session waits for the old
  one's release instead of stealing its lock. Written fresh.
- Services passed into server modules so they test without the engine:
  the same split as the Godot kits' `WorldState` (T-19) and the T-35 smoke
  place.
