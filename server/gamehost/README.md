# server/gamehost: one game world per party (T-22)

Decision: `docs/decisions/0022-game-hosting.md`.

```ts
import { createGameManagerFromEnv } from "../gamehost/src/index.ts";
const { manager } = createGameManagerFromEnv(process.env);
const { url, token } = await manager.start({ partyId, gameSlug: "mp-smoke", version: "main" });
manager.onChange((v) => /* {status, url, token, players, restarts, error} */ {});
```

- `src/local.ts`: `LocalGameHost`, headless Godot per party (port pool,
  memory and CPU caps, 3 restarts then `crashed`, structured logs).
- `src/edgegap.ts`: `EdgegapGameHost`, one Edgegap deployment per party.
- `src/manager.ts`: `GameManager`, player counts, idle stop, crash notices.
- `src/proxy.ts`: `attachPlayProxy(httpServer, ...)`, `/play/:partyId` to
  the party's local world.
- `src/env.ts`: picks the host from the environment.
- `bin/edgegap-push.sh <game> [version]`: builds `edgegap/Dockerfile`, pushes
  it to Edgegap's registry, registers the app version. Skips without
  `EDGEGAP_TOKEN`.

## Persistent worlds (T-24)

`createGameManagerFromEnv(env, { worlds })` hands T-24's `WorldStore` to the
local host: each launch runs in `worlds.session(partyId, gameSlug,
{ gameVersion })` (its args go on the server's command line, the session
collects saves, stop asks the game to save and quit, notices reach the
Board). `GameManager.restart()` restarts a running world so a restored save
loads. Edgegap worlds have no saves yet. `tests/worlds.test.ts` uses a fake
store.

## Environment

| Variable | Default | |
|---|---|---|
| `BP_GAME_HOST` | `auto` | `auto` (Edgegap when `EDGEGAP_TOKEN` is set, else local), `local`, `edgegap`, `off` |
| `GODOT` | `godot` | Godot binary (the image sets it) |
| `BP_WORLDS_DIR` | `/app/worlds`, else `games/` | `<slug>/project` (imported) and `<slug>/web` |
| `BP_GAME_PORTS` | `9100-9199` | port pool for local worlds |
| `BP_GAME_IDLE_MINUTES` | `10` | stop a world after this long with no players (0 = never) |
| `BP_GAME_MEMORY_MB` | `512` | resident memory cap per world (0 = off) |
| `BP_GAME_CPU_PERCENT` | `100` | CPU cap per world over 30 s (0 = off) |
| `BP_GAME_MAX_RESTARTS` | `3` | crash restarts before `crashed` |
| `BP_DEFAULT_WORLD` | `mp-smoke` | world for `join-world` when the party has no game yet (server/app) |
| `EDGEGAP_TOKEN`, `EDGEGAP_APP`, `EDGEGAP_LOCATION`, `EDGEGAP_PORT_NAME` | | Edgegap (optional) |

## Tests

`make gamehost-test`: `tests/local.test.ts` and `tests/edgegap.test.ts` (a
fake game server with Godot's flags, a mocked Edgegap API), then
`tests/godot/` (two real headless mp-smoke worlds, a Godot player each
through the proxy, one party's token refused by the other's world). The
compose test is `deploy/worlds-check.sh` in the CI `image` job. Party-server
wiring: `server/app/tests/game.test.ts`.
