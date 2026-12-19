# Roblox agents, review and publishing

## What it does

AI workers can change a Roblox game and the gates judge it without a
screenshot. The build check (lint, format, Luau types, Lune specs, `rojo
build`) runs first; the playtest gate is skipped because Roblox has no
headless runtime; then a reviewer judges the change from code evidence:
step results, tests by name, the place tree and every server handler a
client can call. A handler that trusts the client is rejected. Roblox Open
Cloud publishing and in-place Luau test runs are built and tested against
mocks, and stay off until Mike adds the keys (`docs/launch.md`, Needs Mike).
Decision: [0037](../decisions/0037-roblox-review-and-open-cloud.md).

## How it works

- **Worker role:** `agents/roblox-programmer/AGENT.md` (Sonnet) with the
  skill `.claude/skills/roblox/SKILL.md`: Rojo layout, strict Luau style,
  server authority (every remote argument checked on the server),
  ModuleScript-first testable design, DataStore limits with `pcall`, no
  deprecated APIs, Roblox community standards. Load it with
  `loadAgent("roblox-programmer", { agents: "<repo>/agents", ... })`; the
  harness picks it for Roblox games in T-38.
- **Gates:** `server/gates/src/nonvisual.ts`.
  - `NonVisualGatePipeline` (a `GateRunner`): build with the engine's
    checks; playtest recorded as skipped (`ok: true`, `skipped: true`, a
    reason); the evidence reviewer; merge.
  - `collectEvidence(copy, build, buildOut)` reads `checks.log`
    (`== roblox-<step>` sections), `steps.txt` results, `sourcemap.json`
    (place tree) and `default.project.json` (folder mapping), and scans
    every non-spec, non-client `.luau` file for `OnServerEvent:Connect` /
    `OnServerInvoke =` handlers, inline or named. Strings and comments are
    blanked first by the shared Luau scanner
    (`server/engines/roblox/luau-scan.ts`: long brackets, escapes including
    `\z`, and backtick strings whose `{...}` parts stay code); the handler
    body runs to its matching `end`. Every handler body must be indented
    deeper than its first line (StyLua's format step guarantees it), and an
    inline `Connect` handler's `end` must be followed by `)`; otherwise the
    boundary is wrong and the handler is listed as unreadable.
  - Files come from the build's sourcemap (what ships: every Script and
    ModuleScript file), symlinks never followed. A handler the scan can't
    follow (a handler from another module, `local ev = r.OnServerEvent`,
    `r["OnServerEvent"]`), is listed as "could not be read", never as
    checked. A named handler is read only when it is a top-level
    `local function name(` or `local name = function(`, defined once,
    before its hookup, and the name appears nowhere else in the file (no
    parameter, `local a, b =` list, `for` variable or call); a global can
    be rebound through `getfenv` without naming it. The `local` must start
    its line (StyLua indents everything inside a block), and no named
    handler is read in a file that uses `getfenv`/`setfenv`. No handler at
    all is read in a file with any StyLua ignore comment (line or block; its
    indentation proves nothing). Fields like `M.onBuy`
    never count as the handler `onBuy`. The name must be the whole hookup
    (`Connect(onBuy)`, `OnServerInvoke = onBuy` alone on its line), and an
    inline `OnServerInvoke = function ... end` must not be continued after
    its `end` (on that line or the next, past comments): forms
    like `onBuy and function ... end` or `onBuy()` are unreadable, and so
    is a `local onBuy = function ... end` whose expression carries on after
    its `end`. Unchecked and unreadable handlers are listed first; past 40 the
    list says how many were cut. `if` expressions don't open a block.
  - A client argument counts as checked when the body compares `typeof(x)`
    or `type(x)` (or asserts it), calls `tonumber(x)`, a `t.*(x)` checker,
    `x:IsA(`, `table.find(..., x)`, a `validate...`/`assertX...`/`checkX...`/
    `isX...` helper with it, or looks it up in an UPPER_CASE table
    (`PRICES[x]`).
  - A test a spec declares that the runner never reported counts as
    failed (the run stopped early).
  - Test lines are kept only when a spec declares that name (literal
    `describe`/`it` strings), once each; a name reported twice is shown as
    failing. The spec sources go to the reviewer too.
  - Every piece of game text sits inside a fence whose name is random per
    request and is stripped from the text; one-line fields lose newlines.
  - `ClaudeEvidenceReviewer`: one Opus call, text only, structured verdict
    (the visual reviewer's schema); system prompt
    `server/gates/agents/nonvisual-reviewer/AGENT.md` ("No visuals are
    available"). `RemoteTrustReviewer` is the rule-based stand-in for
    `--fake` and CI.
  - `gates check|run --game <roblox game>` uses this pipeline (it threw
    before); `--fake` uses the stand-in reviewer.
- **Open Cloud:** `server/engines/roblox/opencloud/`.
  - `config.ts`: keys per feature; off without all of them.
  - `client.ts`: `x-api-key` auth, injected fetch, retries 429 (any
    method) and 5xx or network errors (GET only, so an upload or task is
    never sent twice); the key is redacted from every error, and a key that
    can't be a header value is refused by `config.ts`.
  - `publish.ts`: `publishPlace(rbxl)` (`PATCH /assets/v1/assets/{place}`
    multipart, poll the operation, version = `revisionId`);
    `saveTestPlace` saves without publishing.
  - `luau.ts`: `runSpecsInPlace(game, rbxl, checked)` takes the engine
    check of the same game copy and refuses to run unless it passed with a
    `roblox-test` step; it then saves the place to the test
    place, posts the bundled runner to
    `/cloud/v2/universes/{u}/places/{p}/versions/{v}/luau-execution-session-tasks`,
    polls the task, and returns the report (or the error and logs).
  - `bundle.ts`: the in-place runner, one Luau script with every spec.
    The runner is built first, in a closure: it captures every builtin it
    uses (`pcall`, `string.find`, `table.clone`, `game`, `require`, ...)
    before any spec code exists, and keeps its counters, paths and report
    nonce where specs can't see them. Each spec body then becomes a
    function in a list the runner copies and runs once. A skip counts only
    when a test's error is the very error `place.run` threw for a client
    script in that test. The report carries a random per-run nonce and the
    spec count, and `runSpecsInPlace` refuses a report without them.
    A spec with a stray `end` could close its wrapper and run code at the
    script's top level; the Lune test step, which loads every spec alone
    through the real Luau parser, rules that out, which is why
    `runSpecsInPlace` requires it. `bundleSpecs` also runs a quick scanner
    pre-check (`blocksBalance`) and refuses specs that clearly don't
    balance.
  - `index.ts`: `openCloudStatus()` says which features are on, no network.
  - Keys: `ROBLOX_API_KEY` (scopes `universe:publish`,
    `universe-places:write`, `universe.place.luau-execution-session:write`),
    `ROBLOX_UNIVERSE_ID`, `ROBLOX_PLACE_ID`, `ROBLOX_TEST_PLACE_ID`.

## How to test it

- `cd server/gates && npm test`: `tests/nonvisual.test.ts` (dry: evidence
  parsers, the pipeline, the evidence reviewer request, and the harness with
  fake workers on the task "add a double-jump pad to the obby": the good
  change merges; a Luau type error and a failing spec stop at build; a
  remote that takes jump power from the client stops at the reviewer) and
  `tests/roblox-agent.test.ts` (the role, skill and reviewer prompt).
- `make roblox-test` (CI job `roblox`): the same task on the real tools
  through the RobloxAdapter (`server/gates/tests/roblox/`), `gates check
  --fake` on a Roblox game, and the Open Cloud tests including the bundled
  runner under Lune.
- `cd server/engines && npm test` also runs `roblox/luau-scan.test.ts`
  (blanking, interpolated strings, `\z`, block balance).
- `cd server/engines && npm test`: `roblox/opencloud/opencloud.test.ts`
  against a mocked HTTP layer (off without keys, request shapes, polling,
  refusals, 403 wording without the key, 429 retry, bad task paths).
- Fixture: `server/gates/tests/fixtures/roblox-obby/`; changes in
  `server/gates/tests/roblox-changes.ts`.

## Limits

- The client-trust check is a heuristic hint; the reviewer decides. A
  `typeof` comparison counts even when its result is ignored. A handler
  whose `end` the scan can't place (for example a multi-line nested
  if-expression) is shown as unreadable. A
  validation done in a helper the heuristic doesn't recognize shows as
  "unchecked" (the stand-in reviewer then rejects it).
- The Lune runner (`tools/roblox/test.luau`, fixed here) parses every
  spec alone before running any, and `check.sh` passes the test step only
  when the runner wrote its done file at the very end: a spec that yields
  the main thread used to end the run early with exit 0.
- The bundle's `blocksBalance` pre-check is a scanner and rare forms (`;`
  in a table, a number ending in `.`) can fool it; the guarantee is the
  passing Lune test step `runSpecsInPlace` requires.
- In place, `place.run` of a client script skips only for scripts the
  project maps; a made-up client path is an error.
- In-place runs: client-script tests report SKIP (no player in a Luau
  Execution session); specs that use the Lune mock layer's helpers (like
  `Fire` on signals) behave differently in a real place. Not run for real
  yet (no keys).
- Publish has not been tried against Roblox (no keys); the request shape
  follows the Dec 2026 docs and is pinned by the mock tests.
- The studio (`server/e2e/src/deps.ts`) still makes Godot games, and the
  harness worker still loads `gameplay-programmer`: T-38 picks the engine
  and the role.
- The Genex Roblox plugin named in the brief could not be read (other
  GitHub repositories are blocked from worker sandboxes).

## Borrowed from

- Roblox Creator docs (Dec 2026): Open Cloud
  [Luau Execution](https://create.roblox.com/docs/cloud/reference/features/luau-execution)
  (endpoints, states, limits, 429 backoff),
  [place publishing guide](https://create.roblox.com/docs/cloud/guides/usage-place-publishing)
  (assets API multipart upload and operation poll),
  [data store limits](https://create.roblox.com/docs/cloud-services/data-stores/error-codes-and-limits)
  (the skill's numbers).
- The spec runner's matchers and globals are BuildParty's own Lune runner
  (`tools/roblox/test.luau`, T-35), reused so a spec runs the same in Lune
  and in a real place.
- Evidence-first review instead of screenshots follows T-54c's code-first
  verdict (research R5): measured facts go to the judge with ids, and the
  judge only decides what code can't.
- Server-authority rules follow Roblox's own security guidance for remotes
  ("never trust the client") as widely documented on the Creator Hub and
  DevForum; the allow-list and rate-limit pattern is the standard one.
