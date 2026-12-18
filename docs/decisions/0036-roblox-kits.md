# 0036: Roblox starter kits (T-36)

Status: accepted (T-36). T-37 (agents, publishing) and T-38 (group flow)
build on it.

## Choices

- **Three kits: obby, arena, tycoon.** The three loops most Roblox
  starters use. All multiplayer in one Roblox server; Roblox runs the
  servers, so no BuildParty world server is involved.
- **Kits live in `games/_roblox/<slug>/`, not `games/_roblox/kits/`.** The
  brief named a `kits/` folder, but T-35's adapter (`kits()`, `newGame`)
  and the `roblox` CI job already read `games/_roblox/<slug>/`. Keeping
  that means no CI or adapter path change, and `newGame(slug)` works as-is.
- **Logic is pure or takes its services.** Rules are pure modules; server
  logic (`Game.luau`) gets `save`, `clock` and its instances passed in.
  Specs need no new mocks (no `Touched`, `DataStoreService` or remotes in
  `tools/roblox/mock`), and agents get a clear place to add rules with a
  spec. The cost: the thin `Main.server.luau` wiring is only type-checked
  and built, never run, until there is a Roblox test runtime (Open Cloud
  Luau execution, T-37, behind its key).
- **One `Save.luau`, copied into each kit.** Each kit is copied whole into
  a game, so the module cannot live outside the kit. An adapter test keeps
  the copies identical. Rules: retried loads; a failed load, a newer
  version or a foreign value makes the session read-only for that player;
  migrations by version; `UpdateAsync` that refuses to overwrite a newer
  version.
- **`BPId` attributes** on every key instance (`<kit>.<thing>[.<n>]`)
  are the stable handles for call-outs and agents; names stay readable.
- **Clients read attributes**, not RemoteEvents, for HUD state: the
  smallest replicated surface, testable on the mock DataModel.

## Not chosen

- A shared Luau package (Wally) for Save: one more tool and network fetch
  in the sandbox for a 170-line module.
- Session locking (ProfileStore): useful when players hop servers mid-save;
  a follow-up if a game needs it.
