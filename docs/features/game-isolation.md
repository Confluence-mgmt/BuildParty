# Game isolation

## What it does

Party game code (a game server, a web export, an import, the merge queue's
parse check, hot reload's pack export) runs in a box of its own. From inside,
it cannot see the party server's processes, its environment, the SQLite
database, the data volume, the game store or screenshots, and it cannot write
outside its own folders. Editor runs (import, export) have no network. A fork
bomb or a memory hog is killed without touching the app.

## How it works

- One launcher: `runGodot(kind, cmd, args, opts)` in `server/sandbox/src/run.ts`.
  Every Godot run on party code goes through it; the spawn lint
  (`server/gamehost/tests/godot-spawn-lint.ts`) fails on any other.
- `server/sandbox/src/jail.sh` builds the box inside `unshare`: a tmpfs root,
  the system read-only, only the run's folders (worked out from Godot's
  arguments plus `opts.write` / `opts.read`), private `/tmp`, fresh `/proc`,
  every capability dropped, no-new-privs, a small init that forwards TERM.
- In the Docker image a root supervisor (`server/sandbox/src/supervisor.ts`,
  started by `deploy/entrypoint.sh`) runs each run as its own uid (61001+,
  group `bpgame`); the app asks over a Unix socket. Elsewhere (CI, dev) the
  same box runs in a user namespace.
- Caps: rlimits, a timeout per kind, and a watchdog that kills a run past 16
  processes or its memory cap. Links and special files a run leaves are
  removed before the app reads its folders.
- Hot reload gives a world only its own party's patch folders
  (`ReloadHook.dirs()`).
- World tickets are RSA-signed by the party server; a world gets only the
  public key (`BP_WORLD_KEY`), so game code can check seats but never make
  one. A world ticket claiming more than two minutes (plus 60 s) is refused,
  and a ticket made from the host token seats the host only.

Decision: [0026c](../decisions/0026c-game-isolation.md).

## How to test it

- `make sandbox-test`: plan unit tests and real-Godot isolation tests (probe
  autoload inside import, export and a game server; link sweep; fork bomb;
  memory hog).
- `deploy/isolation-check.sh` (CI `image` job, via `deploy/ci-image.sh`): the
  same through the supervisor in the image, plus the run's uid and the real
  party server's `/proc` and database.

## Limits

- Game servers keep the host network (bound to 127.0.0.1).
- The studio harness's worker tool processes run in the same jail as kind
  `worker` (T-26e, [harness sandbox](harness-sandbox.md)).
- Worlds check tickets with a public key and cannot mint them; a world
  ticket lives two minutes. Build tickets and links stay HMAC (app-only).
- Caps are rlimits plus a watchdog, not cgroups.

## Borrowed from

The jail follows the usual util-linux pattern (`unshare`, bind mounts,
`pivot_root`, `setpriv`) used by bubblewrap-style sandboxes; no code copied.
