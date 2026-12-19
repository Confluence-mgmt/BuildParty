---
name: roblox
description: "Build and check a Roblox game made with Rojo and Luau: strict Luau style, server-authoritative remotes, ModuleScript-first testable design, DataStore limits with pcall, no deprecated APIs, community standards. Use for any Roblox game work in BuildParty."
license: UNLICENSED (written by BuildParty, T-37; not vendored)
---

> **BuildParty's own skill** (T-37), not generated from `vendor/`.
> `scripts/vendor/build_skills.py` leaves this folder alone. Facts checked
> against Roblox's Creator docs in December 2026 (data store limits,
> Open Cloud); the Genex Roblox plugin named in the task brief could not be
> read from the worker sandbox (other GitHub repositories are blocked), so
> nothing here is copied from it.

# Roblox games in BuildParty

A game is a Rojo project: `default.project.json` maps folders of `.luau`
files into the DataModel. `tools/roblox/check.sh <game>` is the one check
(project, lint, format, analyze, test, build). No Studio, no live place, no
screenshots: tests and clear server code are the evidence.

## Layout

```
default.project.json
src/shared/*.luau          -> ReplicatedStorage.Shared   (ModuleScripts: pure rules, shared types)
src/server/*.server.luau   -> ServerScriptService.Server (Scripts: server wiring, remotes, data)
src/client/*.client.luau   -> StarterPlayer.StarterPlayerScripts.Client (LocalScripts: input, UI)
tests/*.spec.luau          -> not in the place; run by Lune
```

Rojo naming: `Name.server.luau` is a Script, `Name.client.luau` a
LocalScript, `Name.luau` a ModuleScript, and `init.luau` (or
`init.server.luau`) becomes its folder. Never put secrets or server-only
rules in ReplicatedStorage: clients can read everything there.

## Luau style

- `--!strict` first line of every game file. Typed function parameters and
  returns; `export type` for shared shapes.
- Tabs, 120 columns, double quotes (the StyLua config); `local` everything.
- `game:GetService("Players")`, never `game.Players`.
- Set every property, then `Parent` last.
- Compare types with `typeof(x)` (Roblox types like `"Vector3"`,
  `"Instance"`), `x:IsA("BasePart")` for classes.
- Luau's `if a then b else c` expressions, `+=`, generalized `for k, v in t`.

## Server authority: never trust the client

The client can send anything, any number of times, from an exploit.

```luau
--!strict
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Shop = require(ReplicatedStorage.Shared.Shop)

local buy = Instance.new("RemoteEvent")
buy.Name = "BuyItem"
buy.Parent = ReplicatedStorage

local lastBuy: { [Player]: number } = {}

buy.OnServerEvent:Connect(function(player: Player, itemId: unknown)
	if typeof(itemId) ~= "string" then
		return -- wrong type: ignore
	end
	local item = Shop.ITEMS[itemId] -- server-side allow-list
	if not item then
		return
	end
	local now = os.clock()
	if now - (lastBuy[player] or 0) < 0.5 then
		return -- rate limit per player
	end
	lastBuy[player] = now
	Shop.buy(player, item) -- the price comes from the server, never the client
end)
```

- Type every client argument as `unknown` and check it with `typeof` before
  use; check ranges (`x == x` rejects NaN, `math.abs(x) < limit`) and
  ownership (is this the player's own pet, plot, tool?).
- Never accept a value the server can compute: position, speed, jump power,
  damage, price, score, cooldown, "I won". The client says what it wants to
  do; the server decides what happens.
- Rate-limit remotes per player. RemoteFunctions: never
  `InvokeClient` and wait on a result you depend on (a client can hang).
- Physics: a client owns its own character's movement, so check distances
  on the server (was the player near the pad?) before granting anything.

## ModuleScript-first, testable

Put rules in pure functions in `src/shared/`, test them with Lune specs,
and keep Scripts thin.

```luau
-- tests/DoubleJump.spec.luau
local DoubleJump = rbx.require("src/shared/DoubleJump.luau")

describe("DoubleJump", function()
	it("allows exactly one extra jump after the pad", function()
		expect(DoubleJump.canJump(1, true)).toBe(true)
		expect(DoubleJump.canJump(2, true)).toBe(false)
	end)
end)
```

Spec globals: `describe`, `it`, `expect(v).toBe / toEqual / toBeTruthy /
toBeFalsy / toBeNil / toBeCloseTo / toThrow / never`, and `rbx.require`,
`rbx.place()` (a mocked DataModel from the project; `place.run(path)` runs
a script). The mock layer covers only what `tools/roblox/README.md` lists;
anything else errors by name. Name each test after the behaviour it proves:
the reviewer matches test names to acceptance criteria.

## DataStores: limits and pcall

Every DataStore call can fail or be throttled: wrap each in `pcall`, retry
a few times with backoff, and never lose a player's data on a failed load.

```luau
local DataStoreService = game:GetService("DataStoreService")
local store = DataStoreService:GetDataStore("PlayerData")

local function load(player: Player): (boolean, any)
	for attempt = 1, 3 do
		local ok, value = pcall(function()
			return store:GetAsync("player_" .. player.UserId)
		end)
		if ok then
			return true, value
		end
		task.wait(2 ^ attempt)
	end
	return false, nil -- do not save over data you could not load
end
```

- Use `UpdateAsync` (not `SetAsync`) for values several servers can write;
  save on `PlayerRemoving` and in `game:BindToClose`.
- Limits (Roblox Creator docs, data stores "Error codes and limits"): per
  server per minute, standard reads, writes and removes 60 + 40 x players,
  lists 5 + 2 x players, ordered writes 30 + 5 x players; per key across all
  servers 25 MB read and 4 MB written per minute; key, store name and scope
  at most 50 characters; a value at most 4,194,304 bytes serialized; storage
  500 MB + 1 MB x lifetime users. Check `DataStoreService:GetRequestBudgetForRequestType`
  before bursts.
- Key by `UserId`, never by name. Store plain tables (no Instances).
- Studio has lower limits; specs never touch real DataStores (mock them).

## No deprecated APIs

| Deprecated | Use |
|---|---|
| `wait`, `spawn`, `delay` | `task.wait`, `task.spawn`, `task.delay` |
| `Instance.new(class, parent)` | set properties, then `Parent` |
| `game.Workspace` / `Workspace` global | `workspace` or `game:GetService("Workspace")` |
| `BodyVelocity`, `BodyPosition`, `BodyGyro` | `LinearVelocity`, `AlignPosition`, `AlignOrientation` |
| `Humanoid:LoadAnimation` | `Animator:LoadAnimation` |
| `:connect`, `:remove`, `:clone` lowercase | `:Connect`, `:Destroy`, `:Clone` |
| polling `while true do ... wait() end` | events (`Touched`, `GetPropertyChangedSignal`, `RunService.Heartbeat`) |
| `LoadString` / `loadstring` | never |

## Community standards

Roblox games are played by all ages. Never add: gore or realistic
violence beyond the game's maturity label, romance or sexual content,
slurs or harassment, real-money gambling or paid random rewards without
disclosed odds, off-platform links or contact details, asking players for
personal information, or impersonating Roblox or real brands. Player text
shown to others goes through `TextService` filtering.

## Before you say done

- `tools/roblox/check.sh <game>` passes (all six steps) in your head: strict
  types, formatted, every spec passes.
- Every acceptance criterion has a test named after it, or an instance the
  place tree will show, or server code the reviewer can read.
- Every remote handler checks every client argument.
- Write a remote handler inline in `Connect(function(player, ...) ... end)`,
  or as a top-level `local function` used only by its hookups: the
  reviewer can't read globals, handlers from other modules, or names that
  are reused, and treats them as unchecked. Never use `getfenv`/`setfenv`
  or StyLua ignore comments in server code.
