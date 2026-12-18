# 0037: Roblox review without visuals, Open Cloud off until keys (T-37)

Status: accepted (T-37). T-38 (Roblox in the group flow) builds on it.

## Context

Roblox has no headless runtime on Linux, so the Godot gate order (build,
headless playtest, screenshot reviewer) cannot run: before T-37 the gates
CLI threw "has no headless playtest" for a Roblox game. Publishing needs a
Roblox account and Open Cloud keys that Mike has not added.

## Choices

- **Playtest gate skipped, not failed.** For an engine without a
  playtester, `NonVisualGatePipeline` (`server/gates/src/nonvisual.ts`)
  runs build, records the playtest gate as `skipped` with `ok: true` and a
  reason ("has no headless playtest or screenshots"), then the reviewer,
  then merge. A skip is visible on the Board and in `gates.json`; it never
  reads as a pass of a play test.
- **The reviewer sees code evidence, not pictures.** The visual reviewer is
  code-blind on purpose (a screenshot is what a player sees). On Roblox the
  only evidence is the code and its checks, so the non-visual reviewer
  (`server/gates/agents/nonvisual-reviewer/AGENT.md`, Opus, text only) gets:
  every check step's result, lint/format/type findings, tests by name, a
  build flag, the place tree from the Rojo sourcemap, the project's folder
  mapping, and the source of every server `OnServerEvent` /
  `OnServerInvoke` handler with a heuristic list of client arguments it never
  checks, and the spec sources. Its prompt says no visuals exist. All game
  text is fenced as untrusted data under a fence name that is random per
  request. A handler the scan can't follow is shown as unreadable, never as
  checked, and test lines only count when a spec declares that name (game
  code can print into the runner's output).
- **Client trust is the reviewer's call, helped by a heuristic.** The
  unchecked-argument list (no `typeof`/`type`/`tonumber`/`t.*`/allow-list
  lookup of the argument in the handler body) is a hint, not a code-decided
  reject: a heuristic has false positives (validation in a helper) and false
  negatives (a checked argument still trusted for a server-owned value).
  The dry stand-in reviewer (`RemoteTrustReviewer`, used by `--fake` and
  CI) rejects on any unchecked argument, failing test or missing build.
- **Open Cloud adapters exist but are OFF until keys.** In
  `server/engines/roblox/opencloud/`, each feature checks its keys first and
  returns `skipped` with the missing names and no request:
  - Place publish: `ROBLOX_API_KEY`, `ROBLOX_UNIVERSE_ID`,
    `ROBLOX_PLACE_ID`.
  - In-place Luau tests: `ROBLOX_API_KEY`, `ROBLOX_UNIVERSE_ID`,
    `ROBLOX_TEST_PLACE_ID`. The brief listed only the key and the test
    place id, but the Luau Execution endpoint is addressed by universe and
    place, so the universe id is needed too.
  Ids must be plain numbers (they go into request paths).
- **Publish follows Roblox's current guide**, not the older
  `POST /universes/v1/{u}/places/{p}/versions` endpoint: `PATCH
  /assets/v1/assets/{placeId}` with a multipart body (`request` JSON with
  `assetType: "Place"` and `published`, plus `fileContent`), then poll
  `/assets/v1/operations/{id}`; the version is `revisionId`. The same call
  with `published: false` saves a version to the private test place.
- **In-place tests are one bundled script.** Roblox servers have no
  `loadstring` by default and no file system, so `bundle.ts` turns each
  `*.spec.luau` into a function body that receives the Lune runner's
  globals; `rbx.require(path)` finds the real ModuleScript from
  `default.project.json` (Rojo's naming rules) and calls `require`. The
  test place is first saved with the game's `.rbxl`, then the task runs on
  that version. Client-script tests report SKIP (no player in a session).
  Spec code shares the script, so the runner is built first, in a closure
  that captures its builtins before any spec exists and keeps its state
  and a per-run report nonce (which the adapter checks) out of the specs'
  sight. In-place runs require a passing Lune test step on the same copy
  (its real parser loads each spec alone, so none can close its wrapper);
  a scanner pre-check refuses obviously unbalanced specs.
- **Retries:** 429 and 5xx retry up to 4 times with backoff from 1 s,
  honouring `Retry-After` (the Luau Execution docs' advice). Errors never
  include the key.

## Not now

The studio's engine choice and picking `agents/roblox-programmer` as the
worker role for Roblox games (T-38, with T-47 owning worker wiring); a
publish button in the app (T-38); a code-decided client-trust check; the
harness still drops lead criteria about "tests" for every engine
(`unseeableCriterion`), which T-38 should relax for non-visual engines.
