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
   that turns on editor plugins (any `editor_plugins` setting or `plugin.cfg`
   in project.godot except Godot's own empty list), has `@tool` in a `.gd`
   file or in a text scene or resource (escapes decoded), a `.gdextension` or
   `.godot/extension_list.cfg`, binary `.scn`/`.res`, compiled `.gdc` or
   `.remap` files, `override.cfg` or `project.binary`, or any symlink. Every
   folder is scanned except Godot's generated root `.godot/` and the game
   repo's root `.git` (a folder, or a worktree's pointer file; nothing may
   load from it and no scripts or scenes may sit in it), extensions in any
   case. Since review round 2 it is an allowlist: only listed file types
   (text scenes and resources, scripts, images, audio, fonts, data), no Godot
   binary resource under any extension, no post-import scripts in `.import`
   files, no root `default_bus_layout.tres`, and project.godot may name a
   resource only for the main scene, the icon and autoloads, each a `res://`
   path inside the game (no `.godot/`, `.git/`, `..`, `user://` or absolute paths;
   the same for every `path=` in scenes and resources). Two review rounds
   found eleven ways around earlier versions, each confirmed on real Godot and
   each now a test. This check is defence in depth: Godot was not designed to
   open untrusted projects safely, so a further way in is likely. The
   boundary that has to hold is godotEnv (no secrets in the env) plus the
   process isolation below. The parse gate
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

## Not covered (open, HIGH: proposed T-26c)

- **Game code can still read the secrets another way.** Game servers and
  editor runs are the app's OS user in the app's container, so a party
  game's script can run `OS.execute("sh", ...)` and read
  `/proc/<party server pid>/environ` (the party server's own environment,
  with every key) or the SQLite file holding the ticket key. Confirmed by
  the PR 68 review. `godotEnv()` stops the direct `OS.get_environment` read
  and editor-run code; it does not stop a game that reads the parent's
  files. The fix is isolation: run worlds and editor runs under their own OS
  user, or in pid and mount namespaces that hide the party server's /proc
  and data folder (the harness's ProcessSandbox does this for its own
  runs), and stop keeping secrets in the party server's environment where
  possible.
- Game servers also keep network access (they serve players).
- The harness's own runs were already sandboxed (ProcessSandbox: clean env,
  no network); unchanged.
