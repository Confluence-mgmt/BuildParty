# Obby kit (Roblox, T-36)

An original obstacle course for any number of players in one Roblox
server: checkpoints in order, a timer from the start pad to the finish,
best times saved per player, a leaderboard and respawn at the last
checkpoint (the start pad after a finish, for a new run). Feature page: [docs/features/roblox-kits.md](../../../docs/features/roblox-kits.md).

## What is in it

| File | What it does |
|---|---|
| `src/shared/Config.luau` | The course (STAGES in order, HAZARDS), save name and version |
| `src/shared/Progress.luau` | One player's run: in-order checkpoints, timer, respawn stage (pure) |
| `src/shared/Times.luau` | Best-time rule, `m:ss.cc` format, leaderboard order (pure) |
| `src/shared/Course.luau` | Builds the parts with stable names and `BPId` attributes |
| `src/shared/Save.luau`, `MemoryStore.luau` | Saving behind one interface; the in-memory store for specs and Studio |
| `src/shared/Sessions.luau` | One live session per user: a quick rejoin waits for the old session's leave to save (T-35b; same file in every kit) |
| `src/server/Game.luau` | Server logic with its services passed in (save, clock) |
| `src/server/Main.server.luau` | Wires Game to Players, Touched, DataStoreService, respawns, a 60 s autosave |
| `src/client/Hud.client.luau` | HUD: stage, best and last time from player attributes |
| `tests/*.spec.luau` | Lune specs (`tools/roblox/check.sh games/_roblox/obby`) |

## Stable ids (for call-outs)

`Course` folder `obby.course`; `Checkpoint<i>` parts `obby.checkpoint.<i>`
(the last one is `obby.finish`, attribute `Stage = i`); `Hazard<i>`
`obby.hazard.<i>`; the HUD label `obby.hud.status`. Player attributes:
`Stage`, `StageCount`, `RunStartedAt`, `LastTime`, `BestTime`, `SaveOk`.
Saved data (version 1): `{ bestTime, finishes }`.

## Where to add features

- New stages or hazards: add entries to `Config.STAGES` / `Config.HAZARDS`.
  Specs check ids stay unique and that every jump stays within
  `Config.MAX_GAP` (6 studs edge to edge) and `Config.MAX_RISE` (2 studs),
  the reach of default Roblox movement. Raise them only together with
  the players' WalkSpeed or JumpHeight.
- Moving or spinning obstacles: a new ModuleScript in `src/shared/` that
  builds and animates them; keep the motion maths pure and spec it.
- Rewards for finishing (badges, coins): in `Game.touch` where the result is
  `"finished"`; add the field to `Game.defaults()` and bump
  `Config.SAVE_VERSION` with a migration if old saves need changing.
- Every rule change gets a spec in `tests/`.

## Limits

- Touch handling is server-side only: no anti-cheat for teleporting to the
  finish beyond the in-order rule.
- The leaderboard covers players in this server (no global OrderedDataStore).
- No Roblox headless run: `Main.server.luau` and the Touched wiring are
  checked by luau-lsp and the build, not run in specs. Publishing is T-37.
