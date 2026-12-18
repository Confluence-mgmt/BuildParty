# server/engines: engine adapters (T-34)

The harness, gates, live reload, the studio pipeline and the party server
talk to a game engine only through an `EngineAdapter` (`types.ts`). Godot is
the first adapter (`godot/adapter.ts`); Roblox (T-35) is next. Decision:
`docs/decisions/0034-m5-engines-prelaunch.md`.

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

A new adapter registers in `registry.ts` and adds one `conformance(...)`
call with a fixture game in `conformance.test.ts`.
