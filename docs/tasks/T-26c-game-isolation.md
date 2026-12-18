# T-26c: isolate every Godot run of party code from the app (HIGH)

- Wave: M3 follow-up (alongside T-34 and T-24e) · Depends on: T-26b (PR 68) · Milestone: M3
- Allowed protected paths: Dockerfile, docker-compose.yml, deploy/
- Source: decision 0026b "Not covered", spot-check of PRs 65 and 66 (finding 4).

## Goal

Party games are written by AI workers from friends' text. Nothing a party
game runs (the game server, a web or .pck export, an import or parse check)
may read the party server's secrets: not through `/proc/<app pid>/environ`,
not from the SQLite file, the git game store or the screenshots.

## Do

1. One launcher, `server/sandbox` `runGodot(kind, cmd, args, opts)`, for every
   run of party code (kind `server`, `export` or `import`). A lint fails on
   any other spawn of the Godot binary.
2. Isolation, layered: a separate unprivileged uid per run (group `bpgame`),
   new PID, mount, IPC and UTS namespaces (only the run's own folders, a
   read-only system and Godot install, a private /tmp, a fresh /proc), no
   network for export and import, every capability dropped, no-new-privs;
   CPU, memory, process and file-size caps plus a wall-clock timeout per kind.
3. File flow: the run sees only the folders it is given; after it ends,
   symlinks and special files it left are removed before the app reads them.
4. Same-party ticket minting: game servers verify world tickets with a public
   key only (may ship as a second PR under this task).
5. Docker image, compose and fly.toml: the bpgame group, a root-only spawn
   supervisor (the app stays non-root), the settings the namespaces need.

## Acceptance checks (tests)

- From inside each kind (server, export, import), a party game script tries:
  reading `/proc/<app pid>/environ` and `cmdline`, listing /proc to find the
  app, opening the SQLite file and the data dir, reading the git store and
  the screenshots, writing outside its work dir, and (export, import) making
  a network connection. Every attempt fails or comes back empty. Runs on real
  Godot in `make sandbox-test` and in the compose stack (`deploy/isolation-check.sh`).
- A fork bomb and a memory hog are each killed without affecting the app.
- The lint fails on a direct Godot spawn.
- The world tests (gamehost, worlds, livereload, live-world, world e2e) still pass.

## Out of scope

- A network namespace for the game server (it keeps the host network,
  bound to 127.0.0.1; T-24e limits loopback).
- cgroup-based caps (rlimits plus a watchdog instead).
