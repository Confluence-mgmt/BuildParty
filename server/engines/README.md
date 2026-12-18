# server/engines: engine adapters (T-34)

The harness, gates, live reload, the studio pipeline and the party server
talk to a game engine only through an `EngineAdapter` (`types.ts`). Godot is
the first adapter (`godot/adapter.ts`); Roblox is the second
(`roblox/adapter.ts`, T-35: Rojo, Lune, Selene, StyLua, luau-lsp through
`tools/roblox/check.sh`). Decisions: `docs/decisions/0034-m5-engines-prelaunch.md`,
`docs/decisions/0035-roblox-toolchain.md`.

```ts
import { engineFor, getEngine } from "../engines/registry.ts";
// The engine its plan.json or GameSoul names; Godot for older games.
const engine = engineFor(gameDir);
if (engine.supports.screenshot) await engine.screenshot!(gameDir, outDir);
```

## Tests

- `npm test`: registry, lint (callers use only the adapter; adapter code
  starts no process) and the conformance contract, no Godot needed.
- `npm run test:godot` (`make engines-test`, needs `GODOT`): the conformance
  runtime checks on real Godot.
- `npm run test:roblox` (`make roblox-test`, needs `BP_ROBLOX_BIN` from
  `tools/roblox/install.sh`): the Roblox runtime checks and
  `roblox/adapter.test.ts` on the real tools.

A new adapter registers in `registry.ts` and adds one `conformance(...)`
call with a fixture game in `conformance.test.ts`.
