# tools/roblox

The Roblox toolchain (T-35, [decision 0035](../../docs/decisions/0035-roblox-toolchain.md)).

```sh
tools/roblox/install.sh                      # pinned tools into the cache; prints the folder
tools/roblox/check.sh games/_roblox/smoke    # lint, format, analyze, test, build
tools/roblox/check.sh games/_roblox/smoke test build   # some steps only
make roblox-test                             # every place + the adapter's tests (CI job `roblox`)
```

- `tools.lock`: name, version, SHA-256 and URL of each tool and of the
  Roblox type definitions. Bump a line, run `install.sh`, update
  `tools/licenses/tools.json`.
- `check.sh`: the one script CI, workers and the engine adapter run. Lint
  always uses `config/selene.toml` (a game cannot switch it off). It
  always runs a `project` step first (no symlinks; every `$path` and every
  file Rojo builds in stays inside the game) and stops if that fails. The
  build step keeps the `.rbxl` only if `verify-place.luau` finds every
  script in it is exactly a checked `.lua`/`.luau` file (no Source from
  meta files, `$properties`, models or sync rules; only Script, LocalScript
  and ModuleScript). Step
  results also go to `$BP_CI_OUT/steps.txt`, which the adapter reads. A
  game's own `stylua.toml` (or `.stylua.toml`) wins over `config/`. Output (`<name>.rbxl`, `sourcemap.json`) goes to `$BP_CI_OUT`,
  default `build/ci/<name>/`.
- `project-paths.luau`: lists a project's `$path`s and Rojo's file list for
  the project step.
- `verify-place.luau`: checks the built place's scripts against the checked
  files.
- `test.luau`: the Lune spec runner. `config/testing.d.luau` gives luau-lsp
  its globals. It reads the game folder once up front, runs each spec
  file's top level and each test in its own coroutine (a test that yields
  and is left unfinished FAILS), loads a fresh mock layer per spec file,
  and last writes `$BP_CI_OUT/lune-result.json`
  (`{"done":true,"passed":N,"failed":M}`). The test step passes only when
  that file exists and says done with 0 failed (T-35b).
- Type checks are strict for every game file (T-35b): the analyze step
  fails any non-spec `.lua`/`.luau` file whose first line is not
  `--!strict` (or that also has `--!nocheck`/`--!nonstrict`), and any
  `.luaurc`, `.robloxrc` or `.config.luau` in the game. Specs may stay nonstrict, so the
  project step refuses a spec file that Rojo would build into the place
  (keep specs in `tests/`).
- `mock/roblox.luau`: the mock layer.

## Writing specs

Specs are `*.spec.luau` files anywhere in the game (usually `tests/`),
hidden and `build/` folders included.

```luau
local Score = rbx.require("src/shared/Score.luau") -- a ModuleScript's value

describe("server script", function()
  it("spawns the pickup", function()
    local place = rbx.place() -- fresh mocked DataModel from default.project.json
    place.run("src/server/Main.server.luau")
    expect(place.game.Workspace:FindFirstChild("SmokePickup")).toBeTruthy()
  end)
end)
```

Matchers: `toBe`, `toEqual` (deep), `toBeTruthy`, `toBeFalsy`, `toBeNil`,
`toBeCloseTo(x, eps?)`, `toThrow(pattern?)`, and `.never.<matcher>`.
`place` has `game`, `localPlayer`, `services`, `run(path)`,
`require(path)` and `instance(path)`.

Specs and game code see only the Luau standard library, the mocks below and
the runner's globals: no Lune `fs`, `net` or `process`. A spec must not
yield: `coroutine.yield()` (in a test or in game code it runs) fails that
test with "yielded and never finished".

## Mock layer

Only what the smoke place and kits use. Anything else errors by name, so a
missing mock never passes silently. Add a name here when you add it to
`mock/roblox.luau`.

| Name | Mocked |
|---|---|
| `game` | `GetService` for Workspace, ReplicatedStorage, ServerScriptService, ServerStorage, StarterPlayer, StarterGui, Players, RunService, Lighting; `game.Workspace` |
| `workspace` | the Workspace service |
| `script` | the running script's instance |
| `require` | a ModuleScript instance mounted by `default.project.json` (cached per place) |
| `Instance.new` | any class; `Name`, `ClassName`, `Parent`, any property; `IsA` (Part, MeshPart, SpawnLocation, Model, Script, LocalScript, ModuleScript, ScreenGui, TextLabel, TextButton, Frame and their bases), `GetChildren`, `GetDescendants`, `FindFirstChild` (recursive), `FindFirstChildOfClass`, `FindFirstChildWhichIsA`, `WaitForChild` (never yields: the child must exist), `SetAttribute`, `GetAttribute`, `GetAttributes`, `GetAttributeChangedSignal`, `Destroy`, `ClearAllChildren`, `GetFullName`; `ChildAdded`, `AttributeChanged`, `Destroying` |
| Defaults | BasePart: Anchored, CanCollide, Transparency, Size, Position, Color; GuiObject: Visible, Size, Position; TextLabel/TextButton: Text; ScreenGui: Enabled, ResetOnSpawn |
| `Players` | `LocalPlayer` (Player1 with a PlayerGui), `PlayerAdded`, `PlayerRemoving`, `GetPlayers` |
| `RunService` | `Heartbeat`, `Stepped`, `IsServer`, `IsClient`, `IsStudio` |
| Signals | `Connect` (returns a connection with `Disconnect`), `Once`, and the test helper `Fire` (synchronous) |
| `Vector3` | `new`, `zero`, `one`, `X/Y/Z`, `Magnitude`, `+`, `-`, `*`, `==` |
| `Color3` | `new`, `fromRGB` |
| `UDim2` | `new`, `fromOffset`, `fromScale` |
| `Enum` | any `Enum.Group.Item` (a named value) |
| `task` | `wait` (returns 0, no sleep), `spawn`, `defer`, `delay` (run now) |
| `typeof` | `"Instance"`, `"Vector3"`, `"Color3"`, `"UDim2"`, `"EnumItem"` for mocks |
| Others | `warn`, `tick`, `time`, `os.clock/time/date` |
