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
- **Env (T-26g, decision [0026g](../decisions/0026g-sandbox-env-network.md)):**
  `unshare` and `jail.sh` start with `jailEnv()`: a fixed PATH plus the
  run's variables renamed `BP_RUNENV_<name>`. jail.sh applies them with
  `env -i` only after the uid drop, inside the new root. `BASH_ENV`, `ENV`,
  `LD_*`, `GCONV_PATH`, `SHELLOPTS`, `BASHOPTS`, `PS4`, `BASH_XTRACEFD` and
  non-shell names are refused for every run.
- **Egress lock (T-26g):** the supervisor adds an iptables and ip6tables
  OUTPUT rule rejecting everything but replies from uids 61001-61257, and
  checks it again before each run with a network. Game servers still accept
  players (the `/play` proxy dials them; replies flow) but open nothing
  themselves. Without the rule, game servers are refused
  (`BP_SANDBOX_EGRESS=open` allows them outside production), and in
  production `runGodot` refuses them in any mode but uid.
- **Template link (T-26g):** the sweep keeps `.local/share/godot/export_templates`
  only for export and import runs, and only when it points exactly at the
  real templates folder.
- **Real workers (T-26g):** `runSandboxed` refuses an unjailed filesystem run
  whenever `realWorkers()` is true, whatever the caller's flags.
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
  party server's `/proc` and database. Since T-26g it also runs
  `tests/env.test.ts` against the live supervisor (probe P2: a spawn with
  `BASH_ENV` or `LD_PRELOAD` is refused), and the game-server probe must fail
  to dial the app's port and the internet (the egress lock).
- `server/sandbox/tests/env.test.ts` (T-26g): `jailEnv`, refused names, the
  command's env in userns mode, and probe P1 (a `BASH_ENV` hook never runs
  before the jail exists). `tests/plan.test.ts`: probe P3 (a planted template
  link to `/data` is swept). `server/harness/tests/isolation-cli.test.ts`:
  `runSandboxed` refuses real workers without isolation.

## Limits

- Game servers keep the host network (bound to 127.0.0.1). In the image the
  egress lock stops new outbound connections; in userns mode (CI, dev) there
  is no lock (production refuses game servers there), and abstract Unix sockets stay reachable in both (a netns per
  world is the follow-up).
- No disk quota per world, and the `/tmp` and `/dev/shm` tmpfs are not
  counted against the memory cap (T-26g open items).
- The studio harness's worker tool processes run in the same jail as kind
  `worker` (T-26e, [harness sandbox](harness-sandbox.md)).
- Worlds check tickets with a public key and cannot mint them; a world
  ticket lives two minutes. Build tickets and links stay HMAC (app-only).
- Caps are rlimits plus a watchdog, not cgroups.

## Borrowed from

The jail follows the usual util-linux pattern (`unshare`, bind mounts,
`pivot_root`, `setpriv`) used by bubblewrap-style sandboxes; no code copied.
T-26g's env handling follows sudo's `env_reset` and bubblewrap's
`--clearenv` (privileged steps start with a known env; the caller's is
applied after the drop). The egress lock uses iptables' `owner` and
`conntrack` matches, as per-uid firewalls such as Android's netd do.
