# T-28: game store (one git repo per game) + export

- Wave: M4 wave 1 (with T-27) · Depends on: M3 T-20, T-21, T-23 merged · Milestone: M4
- Allowed protected paths: (none)

## Goal

User games live outside our source repo, each with its own history and
versions, and anyone allowed can download a clean Godot project.

## Files

`server/gamestore/` (new); small adapter changes in `server/harness`
(worker copies skip `.git`), `server/gamehost` (a project resolver hook),
`server/app` (store games, commits, the export route); `Makefile`,
`deploy/build-app.sh`; decision 0028.

## Do

1. `GameStore` API: create (from a kit or a tag), workspace, commit, tag,
   listVersions, read, delete (soft). Bare git repos under
   `data/games/<gameId>.git`, through a small safe git wrapper with no shell.
2. `ObjectStore` for builds and assets: local disk by default, an
   S3-compatible (R2) adapter when R2 keys exist. Web builds per version.
3. Harness, livereload, worlds and gamehost work on GameStore workspaces.
   The old `games/` path stays for kits and fixtures.
4. Migration script: move the games T-08's studio created into the store,
   keeping their history, and remove them from the monorepo afterwards.
5. Export: `GET /games/:id/export?version=` returns a zip with the Godot
   project at that tag (no `.buildparty` secrets or server internals), a
   README (kit, credits, licenses, asset manifest) and the recipe files. It
   opens in stock Godot 4.6.3 (a test imports the zip headless).

## Acceptance checks (each becomes a test or CI step, written first)

- Create, edit, tag, read and export round trips (`server/gamestore/tests`).
- The harness running on a store workspace (`tests/harness.test.ts`).
- The migration on a fixture (`tests/migrate.test.ts`).
- The exported zip imports headless with 0 errors (`tests/godot/export.test.ts`,
  in `make gamestore-test`).
- `ci` green; all M3 tests still pass.

## Out of scope

Publishing and the gallery (T-29), remix (T-30).
