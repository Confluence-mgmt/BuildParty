# 0026b: party game code never sees the app's secrets

- Status: accepted (T-26b, Dec 17 2026)
- Context: spot-check of PR 54 and PR 64 (`build-process/spot-checks/pr54-pr64.md`)

## Problem

Party games are edited by AI workers from friends' chat and call-out text.
Three places started Godot on a party's game with the whole `process.env`
(Node's default when `env` is not given): the game server
(`server/gamehost/src/local.ts`), the per-party web export
(`server/app/src/live.ts`) and the merge queue's parse gate
(`server/app/src/queue.ts`, `--import`). Hot reload's pack export and import
(`server/livereload/src/pack.ts`) did the same. A prompt-injected change could
read `OS.get_environment("ANTHROPIC_API_KEY")` or use the ticket key to mint
tickets for any party. Imports and exports are editor runs: we checked that a
`@tool` autoload and an enabled editor plugin both run during
`godot --import` and read the env.

## Decision

1. **One env for every Godot run on party code:** `godotEnv(extra, opts)` in
   `server/gamehost/src/godot-env.ts`. It holds PATH, a private HOME and XDG_*
   folders (the game server: inside its own data folder; everything else: a
   temp folder removed afterwards), the export templates linked in, the host's
   `BP_GAME_*` settings for the game server, and what the caller passes.
   Names that look like secrets (KEY, SECRET, TOKEN, ...) are refused, except
   `BP_WORLD_KEY` (below) and `BP_GAME_TOKEN`. A test
   (`server/gamehost/tests/godot-env.test.ts`) scans every server source file
   and fails on a Godot spawn or execFile that passes `process.env` or no env.
2. **No editor code in party games.** `checkPartyProject()` refuses a game
   that enables `[editor_plugins]`, has a `@tool` script (files, or built-in
   scripts in scenes and resources), or a `.gdextension`. The parse gate
   returns it as a build-gate failure in plain words (the buddy passes it
   on); the web export and hot reload's import and pack export refuse it too.
   GUT (`addons/gut`) is vetted only for the harness's own sandboxed test runs
   (it is COPY_ONLY and never merged into a party game).
3. **The game server gets a per-party key, never the ticket key.** World
   tickets are signed with `worldTicketKey(ticketKey, partyId)` (HMAC-SHA256,
   label `bp-world-key-v1`, `server/auth/src/worldkey.ts`); build tickets and
   signed links keep the ticket key. The game host derives the same subkey and
   passes it as `BP_WORLD_KEY`. A leaked subkey opens that party's world seats,
   which its game server can already grant, and nothing else.

## Why not asymmetric signatures

Godot can verify RSA but not Ed25519; RSA tickets would be long for a
WebSocket URL, and the subkey gives the same containment (one party, world
seats only) with the HMAC verifier the worlds already have.

## Not covered

- Game servers still run as the app's OS user, in the app's container, with
  network access (T-22 follow-up). The env and editor checks remove the
  secrets, not the process's other powers.
- The harness's own runs were already sandboxed (ProcessSandbox: clean env,
  no network); unchanged.
