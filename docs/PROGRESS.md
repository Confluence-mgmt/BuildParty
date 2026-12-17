# Progress

Every PR updates this file. Workers: read this first, then your task file in
`docs/tasks/`.

## Done

| Task | What | PR |
|---|---|---|
| T-01 | Repo scaffold: CLAUDE.md, spec, tasks, hooks, CI `ci` gate, test skeleton | T1 scaffold PR |
| T-02 | Godot 4.6.3 headless CI: import, GUT tests, Web export, screenshot per game; `games/smoke` canary; `scripts/ci/` | T-02 PR |
| T-03 | Vendored Summer skills and templates, Genex Godot plugin, OpenGame debug protocol, with pins, licenses and checks | T-03 vendor PR |
| T-04 + T-04b | Cloudflare Pages previews: one site, game per `/<game>/`, PR preview `pr-<n>` with a PR comment, production on main; headless browser check local and live; files over 20 MiB gzipped plus fetch shim (25 MiB Pages limit); decision 0005 | PR #4, T-04b PR |
| T-05b | CI follow-ups: `.github/workflows/harness-live.yml` active (manual run, skips without the key); SHA-256 pins for Godot, export templates and GUT (`scripts/ci/checksums.sha256`, fail on mismatch); Godot cache in the `test` job; cache keys include the pins; `matrix.game` passed via env; guard reads lettered task files (`T-05b`) exactly | T-05b PR |
| T-07 | Quality gates in the harness: build check, headless playtest (`godot/playtest.gd`: 10 game seconds, movement probe, seeded random input, screenshots and frame sheet), code-blind reviewer (GameSoul, style bible, playtest images), merge; debugger loop on `docs/debug-log.md` (4 seeded entries); agent folders for reviewer, playtester, debugger (`server/gates/`, `docs/decisions/0007-gates.md`). Live reviewer check (neon pink rejected) runs with `harness-live` | T-07 gates PR |
| T-05 | Studio harness: `harness run` CLI, lead and workers on the Claude Agent SDK, worker copies, ProcessSandbox, Godot health check, code-blind judge, 3-attempt stuck rule, budgets (`server/harness/`, `docs/decisions/0004-harness.md`). Live acceptance: run `harness-live` by hand (T-05b added the workflow) | T-05 harness PR |
| T-06 | Solo question flow: one question at a time with a recommended default and why, IP and scope guardrails, writes `.buildparty/GameSoul.md`, `style-bible.md` and `plan.json` (`server/flow/`, `app/flow/`, `docs/decisions/0006-question-flow.md`). Live model test not yet run: needs the API key | T-06 flow PR |
| T-09 | M2 wave 1: shared protocol (`packages/protocol`: zod schemas, types, client and server messages, version 1, generated `docs/protocol.md`) and Board logic (`packages/board`: pure actions for cards, votes, tie-breaks per mode, lanes, plan, tasks, path claims, status; 100% line coverage); root npm workspace; decision 0009 (M2 app server) | T-09 PR |
| T-10 | M2 wave 2: party server in `server/app/` (Colyseus `party` room per party, roomId = partyId; HTTP parties, invites, health; invite, host and member tokens hashed in SQLite via Drizzle; append-only event log plus snapshots, restore at boot; `BuddyGateway` with a stub; per-member rate limits; 6 people, 2 tabs each; private rooms made only by the server); decision 0010; 3-client integration test with restart and a SIGKILL crash test (`make app-test`) | T-10 PR |
| T-17 | Deploy readiness: one Docker image (`Dockerfile`: Node 22 LTS, Godot 4.6.3 headless plus Web templates from the CI pins, harness, party server, web build served as static files, drops to the `node` user, healthcheck), `docker-compose.yml` with a SQLite volume, CI `image` job in the `ci` gate (`deploy/ci-image.sh`), `deploy/fly.toml`, `deploy-app.yml` (skips without `FLY_API_TOKEN`), `docs/deploy.md`. Needs from Mike: FLY_API_TOKEN (optional, M2 works without it) | T-17 PR |
| T-11 | M2 wave 2: web client in `app/web/` (React + Vite + TS): `/` start a party, `/join/:token` name entry, `/party/:id` lobby with Board (cards, votes, merged parents, lanes and claim, tasks by lane with gate badges, live status), host controls (mode, leader, next phase, approve plan), buddy chat (typing, mic "voice later"); phone tabs and desktop three columns; mock Colyseus server on `packages/board` (`app/web/mock/`); Vitest + Playwright (2 browsers on the mock) in `make web-test`; decision 0011 | T-11 PR |
| T-12 | Buddy agent, one per friend: greets, interviews with the T-06 ideate steps, drafts a pitch card and posts only after a yes to "May I post this?", relays other friends' cards (reaction = vote, worry or add-on = card after consent), leader-mode add-ons and worries addressed to the leader, phase changes and failures in plain words; Haiku for small talk and routing, Sonnet for questions and pitch cards; per-member spend cap; memory behind `MemoryStore`; T-10's `BuddyGateway` (`server/agents/buddy/`, `agents/buddy/AGENT.md`, decision 0012) | T-12 PR |
| T-13 | Director and group modes: everyone pitches (wait for every connected pitch or a timeout or host skip, overlap and conflict lines as Director idea cards, 2 or 3 merged cards with parentIds, vote, tally, runoff), one leader (leader's pitch is the base, others' pitches, ideas and a fix card per objection are suggestions the leader takes with +1 or passes with -1), inspire us (4 vibe chips, vote, 3 pitch cards, vote); mode switch keeps cards and votes; on a winner writes `games/<slug>/.buildparty/GameSoul.md` with T-06's writer and moves the party to realize; Opus with checks and built-in fallbacks, $1 per party cap (`server/agents/director/`, `agents/director/AGENT.md`, decision 0013) | T-13 PR |
| T-14 | M2 wave 3: realize together in `server/agents/producer/`: the group answers T-06's realize questions as quick votes (default preselected, host or leader lock, timeout takes the default), the Art Director (Sonnet) offers 3 style options and writes `style-bible.md` from the winner (style frames: interface plus stub), the Producer (Opus) splits the brief into 3 to 6 lanes with owners proposed from friends' interests, `plan.json` = T-06's plan plus lanes and `laneId`, approval by mode (majority, leader, host), rejections revised, then `HarnessAdapter` queues one harness run per lane task with Board status and StatusLines; `agents/producer/`, `agents/art-director/`, decision 0014; `make producer-test` (5 scenarios plus a real `harness run --fake` on games/smoke), `make producer-live` | T-14 PR |
| T-18 | M3 wave 1: game netcode foundation. `Net` autoload in `games/_shared/net/` (Godot WebSocket multiplayer: `start_server`, `join` (the brief's `connect`), `start_offline`, join and leave signals, spawn helper, sync helper, `send_to_server` and `sender_owns` for server authority, party token checked in the auth step, `--server` flag), copied into games by `scripts/game/sync_net.py`; `games/mp-smoke/` (squares that move, a shared counter, phone fit); `make mp-test` in `make test`: headless server plus 2 scripted clients agree 1 s after the last change (wrong token refused, screenshot per client), then 2 browsers (desktop and phone) on the Web export see 2 players; decision 0018 | T-18 PR |
| T-25 | M3 wave 1: asset router in `server/assets/`: one `AssetRouter.generate()` for style frames, sprites, tiles, UI and icons; providers `openai-images` (GPT Image `gpt-image-2.5-flare`), `fal` (FLUX.1 schnell) active only with their key, and a deterministic keyless placeholder (palette-only shapes plus a label); per-party budget with reserve and settle, one retry per provider, fallback to the placeholder; reuse by key; key-out, trim, power-of-two tiles; Godot `.import` (real `godot --import` test); manifest `.buildparty/assets.json`; CLI `server/assets/bin/assets.mjs`; `agents/asset-maker/AGENT.md`; `AssetStyleFrames` fills T-14's `StyleFrameProvider` and the realize step posts 3 Director image cards for the style vote; `make assets-test` (in `make test`), `make assets-live` and harness-live suite `assets`; decision 0025. Needs from Mike (optional): OPENAI_API_KEY or FAL_KEY | T-25 PR |
| T-24 | M3 wave 2: persistent worlds. `Persist` autoload and helper in `games/_shared/persist/` (copied by `scripts/game/sync_persist.py`): versioned JSON envelope with Godot's typed `from_native` state, `STATE_VERSION` plus `migrate_state()` steps, load the newest save that works and report it (`loaded.json`), autosave while players are in, save on last leave and on a stop request, never before loading. `server/worlds/`: `WorldStore` (SQLite via Drizzle, save files on the data volume, last 10 per world, unchanged state not stored twice, host-only restore that keeps history, thumbnails), `WorldSession` (the hook for T-22's game host: args, collect every 2 s and on exit, stop = save and quit), routes for "Continue a world" mounted on the party server, and the Party panel section in `app/web`. mp-smoke has a WorldState (state 2, with a state-1 migration example). `make worlds-test` (in `make test`): real mp-smoke server round trip, last-leave save, `kill -9` restore within one autosave interval, migration, fallback to the last compatible save, host restore; decision 0024 | T-24 PR |
| T-15 | **M2 done.** The party server runs the real agents (`server/app/src/agents.ts`, `BUILDPARTY_MODELS` live, fake or none): buddies with memory in SQLite (`buddy_memory`), the Director on Board events, realize together on the Director's whole GameSoul.md (`ideateFromGameDir`: genre, loop, mechanics, tone, scope and Later survive), T-25's three style frames on the style vote (served at `/game-files/<slug>/.buildparty/style-frames/`), lanes, plan approval or send-back, then a dry harness build on a stand-in kit and a play link at `/play/<slug>/` for everyone. Protocol 2 (`welcome`, `session`, `realize-vote`, `reject-plan`, `skip-wait`, typed card links), Board `setGameSlug`, party scope guard, buddy cap from the host's budget. Client: phase banner with play link and host skip, group vote with style frames and lock, plan approval with send-back, mode picked at creation. Tests: `party-flow.test.ts` and `handoff.test.ts` (in `make app-test`), the three-browser e2e (`make party-e2e`, CI job `party-e2e` in `ci`, video plus screenshots on desktop and phone), harness-live suites `buddy`, `director`, `producer`, `party` (manual, never run yet); decision 0015 | PR #26 + T-15 part 2 PR |
| T-22 | M3 wave 2: game server manager in `server/gamehost/`: `GameHost` (`start` returns `{url, token}`, `stop`, `status`, `logs`) with a `local` adapter (headless Godot `--server` per party, port pool 9100-9199, memory and CPU caps by a /proc watchdog, 3 crash restarts then `crashed` plus a party notice, structured logs) and an `edgegap` adapter (one deployment per party, on only with `EDGEGAP_TOKEN`, mocked-API tests, `bin/edgegap-push.sh`); `GameManager` (player counts from the proxy, idle stop after 10 min); `/play/:partyId` WebSocket proxy on the app's own origin (wss:// behind TLS, phones need no extra port); protocol `game` server message and `join-world` client message; routes `GET/POST/DELETE /parties/:id/game`, `GET /parties/:id/game/logs`; "Join world" in the web client; image builds every Net game into `/app/worlds/<slug>/{project,web}` (`deploy/build-worlds.sh`), served at `/worlds/<slug>/`; compose test `deploy/worlds-check.sh` in the `image` job (2 parties, 2 separate Godot worlds, one party's token refused by the other's world); `make gamehost-test` (real Godot too); decision 0022. Needs from Mike (optional, for scale): EDGEGAP_TOKEN | T-22 PR |
| T-16 | **M2 wave 5: play together.** Part 1 (PR #31): unclear consent replies go to a Haiku classifier (`server/agents/buddy/src/consent.ts`); the regex stays the fast path; a model yes counts only when every word is on a yes/filler allowlist (no hedge, no emoji); unsure re-asks once in simpler words. Part 2: `server/agents/feedback/` (`Playtest`: the host freezes the game as version n, a git commit plus tag `bp-v<n>` in the game's own repo and build id, served at `/play/<slug>--v<n>/`; play time host-set, default 5 min, or End; each buddy asks "Fun 1 to 5?", "One thing to change?" and "OK to share it with the group?" (consent reader), or the client's form; notes per version in `data/playtests/<slug>.json`; the Director (Opus, checked, built-in keyword clustering fallback) clusters the notes into 3 to 6 tasks with lanes, acceptance checks and the notes behind each; `RealizeSession.nextSprint` puts them through T-14's approval, then the harness queue and a new build; version history with play links and average fun; host-only rollback = one new commit reverting everything after the tag, restore fallback), protocol 3 (`playtest-start`, `playtest-end`, `rollback` with `confirm: true`, session `playtest`, `sprint`, `versions`), client Playtest panel, feedback form, next sprint with its notes, Versions with a rollback confirm. Tests: `make feedback-test` (git rollback, clustering, conversation, the sprint through approval into the harness queue), the server flow and the three-browser e2e extended through a playtest, the next sprint, a second build and a rollback; decision 0016 | PR #31 + T-16 part 2 PR |
| T-19 | M3 wave 2: three multiplayer game kits in `games/_kits/` (platformer from 2d-brario-platformer, arena from 2d-vampire-survivor-roguelike, open-world from 3d-procedural-road-world; MIT, attribution in each `KIT.md`): one hero per connection through `Net`, server-authoritative enemies and pickups, name tags, phone stick and buttons, `WorldState.get_state()`/`set_state()`, `bp_id` on every pointable node. Shared kit helpers in `games/_shared/kit/` (copied by `scripts/game/sync_kit.py`). `scripts/ci/kit_check.py` (server, 2 rendered clients and a late joiner converge; run by `check.sh` and the `check-local` job; screenshots as base64 on CI), `make kits-test`, kits in the CI game matrix (`scripts/ci/game-dir.sh`). The flow and Director recommend `mp-platformer`, `mp-arena`, `mp-open-world` in a party and then play online (playerCount up to 6); decision 0019 | T-19 PR |
| T-15b | Director hand-off fixes: the pitch (GameSoul.md, the Board's winning card, Opus's fold-in) never promises an add-on parked in Later (`splitAddOns`, `promisesParked` in `server/agents/director/src/soul.ts`); realize keeps the Director's win condition, and its "Not this" line when the solo or online mode still matches (`carryDirectorLines` in `server/agents/producer/src/handoff.ts`; the plan's win-screen task follows); `handoff.test.ts` covers everyone, inspire and leader modes and every IdeateResult field ([task](tasks/T-15b-director-handoff.md)) | T-15b PR |
| T-27 | M4 wave 1: accounts with passkeys in `server/auth/` (SimpleWebAuthn 14, mounted at `/auth`, same SQLite): accounts (generated avatar, `isAdmin` only from `ADMIN_ACCOUNT_IDS`), several passkeys per account (Add a device), httpOnly Secure SameSite=Lax session cookie with a fresh id at every sign-in, CSRF (JSON + Origin + Sec-Fetch-Site on every mutating route, `X-CSRF-Token` for signed-in ones); "Save my stuff" makes the account and claims every seat the browser holds (member or host token as proof, one account per member record); My games (`/me/games`: hosted or joined, last played, Continue issues a fresh member token for any device); `AuthProvider` with Discord (on only with `DISCORD_CLIENT_ID` and `DISCORD_CLIENT_SECRET`). Web: `/account`, `/me/games`, links on the home page and party panel. Tests: `make auth-test` (in `make test`: software passkey, session fixation, CSRF, claim race, isAdmin escalation, Discord on a mocked OAuth server), `server/app/tests/accounts.test.ts`, and the virtual-authenticator browser test in `party-e2e`; screenshots `docs/screenshots/T-27/`; decision 0027 | T-27 PR |
| T-15c | CI apt 403 flake fixed (the Dec 2026 runner images already ship xvfb and Mesa, so the wrapper now skips apt entirely there; the cache and retries cover images that do not): the Ubuntu 26.04 runner's `packages.microsoft.com` repo answered `InRelease 403` and failed `apt-get update` (Install xvfb step, and `make test`'s Xvfb install). Every CI apt call now goes through `scripts/ci/apt-install.sh`: 3 tries with backoff and `Acquire::Retries=3`; on CI a third-party source that answers 403 is switched off for the job, an Ubuntu mirror that answers 403 twice is swapped for `archive.ubuntu.com`; failure names the packages and the mirror; `.deb` cache in `~/.cache/buildparty/apt` (`actions/cache`, keyed on runner image version plus package list; a hit installs offline with `dpkg -i`); `--update-only` runs before every `playwright install --with-deps`. Package list `scripts/ci/display-packages.txt`. `ci.yml` `test` job installs Xvfb with the cache before `make test`. Tests `tests/test_apt_install.py` (stub apt: retry, source switch-off, mirror fallback, failure message, cache hit, no direct apt) | T-15c PR |
| T-27b | Deploy-safe origin for accounts: `PUBLIC_URL` required with `NODE_ENV=production` (the server stops at boot with a clear error), origin check, passkey rpID and the cookie `Secure` flag from it; `X-Forwarded-Proto`/`-Host`/`-For` believed only from `TRUSTED_PROXY` (IPs, CIDR, `loopback`, `private`), so a client cannot pick its own origin or rate-limit bucket, and behind Fly the passkey rate limit is per person; `server/auth/src/origin.ts`, `deploy/fly.toml` (`TRUSTED_PROXY = "private"`), `docs/deploy.md`. Tests: `server/auth/tests/proxy.test.ts` (in `make auth-test`) and `server/app/tests/boot-origin.test.ts` (real entry point, in `make app-test`). **Covers T-32 fix 6c: T-32 should skip it** | T-27b PR |
| T-20 | M3 wave 3: hot reload into the live world. `server/livereload/` (`LiveReload`): diffs a merged game against what is live and picks **live patch** (scenes, scripts no autoload holds, resources: a `.pck` from `godot --export-pack` with a generated filtered preset, binary-token scripts, plus an undo pack) or **restart** (`project.godot`, export presets, an autoload and what it preloads, a `class_name`: snapshot, new build with `--reload-restore` and the same token, clients back on their own, old build again if the new one fails); one reload at a time per party; Board notice and status line per reload (what, who asked, how long); a failed reload appends to the failure log and marks the harness run failed. `Reload` autoload in `games/_shared/reload/` (`scripts/game/sync_reload.py --register`): prepare (download plus SHA-256), in-place script reload, re-instance the main scene with `set_state()` on one ordered stream, server-side undo of a broken patch, `{base, patches}` versions with `_hello`, catch-up for late joiners and failed clients (their player state carried over), "world updating..." overlay and reconnect, desktop self-restart or page reload on a new base, crash restarts reload live patches. Hooks: `runHarness({ onMerged })`, `LocalGameHost({ reload })` (`projectDir`, flags), `StartRequest.keepToken`; kit worlds keep their connection when re-instanced (`kit_boot.gd`). `make livereload-test` (in `make test`): unit tests, then real Godot on the platformer kit with the real game host and `/play` proxy, 2 headless friends and a late rendered one: live patch (speed 200 to 400, places and coins kept, all converge), late joiner plus a failed download (both catch up), crash restart (live patches back once), restart path, broken patch (rolled back, world untouched, logged), restart to a crashing build (old build back from the snapshot, same token), no unexpected errors; timings below; decision 0020 | T-20 PR |
| T-24b | Saves on the three multiplayer kits: `Persist` in `games/_kits/{platformer,arena,open-world}` (autoload after `Net`, WorldState in `bp_world_state`), `STATE_VERSION` 2 with a `migrate_state(1, ...)` step and a stub for the next; players keyed by member id, not display name (the PR 32 spot-check bug: two "Sam"s collided) through the shared `games/_shared/kit/player_roster.gd` (restore on join, friends who left stay in the save, version 1 saves matched by name once, a new connection with an id already online takes over the live hero and the older one becomes `<id>~2`, never saved); clients send `set_member_id` (`--member=` / `?member=`, else a device id in `user://`), and the party's Join world link adds `member` and `name`; `persist.gd` treats `set_state() == false` as a failed load (falls back to an older save); `kit_check.py` now asserts the coin or beacon was taken before the late client joined and that the late client sees it; KIT.md "Saves" (5 lines for agents). Tests: GUT `tests/test_saves.gd` per kit; `server/worlds/tests/godot/kits.test.ts` (in `make worlds-test`): real kit servers killed with `kill -9` and restored with two "Sam"s reconnecting, losing at most one autosave interval, a stop round trip and a state 1 migration per kit; decision 0024b ([task](tasks/T-24b-kit-worlds.md)) | T-24b PR |
| T-08c | **Done (dry).** Input demos prove a mechanic to the gates: the worker writes `.buildparty/demos/<taskId>.json` (timed inputs, optional spawn or scene, up to 6 marked shots, 1 to 20 state checks on the player, a node path or a group count; a point check or a min/max window, optionally relative to time 0; 30 s at most; schema `DemoSchema` in `server/gates/src/demo.ts`, exported to `games/_shared/demo/demo.schema.json`). The replayer `games/_shared/demo/demo.gd` runs inside `playtest.gd --demo` (copied next to it, no autoload entry needed): fixed 30 fps, seeded RNG restarted when the game is in play, marked screenshots, a contact sheet, `demo-result.json`. Playtest gate: a failed expectation fails it; a mechanic task (`GateInput.mechanic`, else a word check) without a demo fails with "Add an input demo"; random play still runs after a passing demo as the crash and soak check. Reviewer gets the demo frames first and every expectation with its measured value; its prompt now judges mechanics from the demo. Harness passes `taskId` to the gates and tells the worker the demo file; the live studio passes the plan task id (the fake studio does not, so dry runs keep T-07 behaviour); CLI `--task-id`. Tests: `server/gates/tests/demo.test.ts` (mocked: schema, missing, invalid, failing and passing demos, reviewer payload snapshot) and `tests/godot/demos.test.ts` (real Godot on the platformer kit: double jump, coin score, critter stomp, each passing on the good build and failing on a broken one; 5 identical runs). No model calls, $0. Decision 0008c ([task](tasks/T-08c-input-demos.md)). **Live check ran in T-08b batch 6 and missed the 2-of-3 bar (1 of 8 and 0 of 8 tasks accepted, robots stopped at the $0 baseline); see T-08b notes** | T-08c PR |
| T-21 | M3 wave 3: call-outs in the live world. In-game picker `games/_shared/callout/` (copied to each kit as `addons/bp_callout` by `scripts/game/sync_callout.py`): C key or long-press (0.6 s), physics pick then nearest `bp_id` node, JPEG screenshot with marker, sent to the web shell by same-origin `postMessage`/BroadcastChannel (desktop: `--callout-out` file or `--callout-ws`). Protocol (additive, still v3): `CalloutRequest`, chips, status, `Session.callouts`. Board `addTask` (keeps the approved plan; unknown owner lands in a Director-owned "Call-outs" lane). Router `server/agents/callout/` (`CalloutRouter`: object to scene file to lane by Board path claims, then history, then object id, else Director; Sonnet 5.5 vision drafts title, acceptance and a one-line confirm with a built-in fallback; caller buddy confirms yes/no; task assigned to `lane:<id>`; owner's buddy notified; runs through the harness when the plan is approved and no build is running; "Fixed, take a look!" when the task merges). Server route `POST /parties/:id/callouts` (1.5 MB, member or host token, 1 per 3 s burst 3) and `/callout-shots/`. Web: "Play here" world overlay, call-out sheet (screenshot + marker, chips, text), Call-outs panel linked to Board tasks. Tests: kit GUT pick tests (2D and 3D), `server/agents/callout` router tests plus a real-Godot scripted call-out (`make callout-test`), `server/app/tests/callouts*.test.ts`, web unit + Playwright `callout.spec.ts`; screenshots `docs/screenshots/T-21/`; decision 0021 | T-21 PR |
| T-23 | M3 wave 4: live merge queue for many lanes. `server/mergequeue/` (`MergeQueue`, one per game, the only writer of the live folder): harness hook `HarnessOptions.submit` (each attempt starts from `queue.copyLive`, a frozen base and its version; an accepted change goes to the queue, not into the folder; base moved in its own lane = another attempt, outcome `queue_rework`); content rebase on the live version; conflicts with another lane's live change or Board claim go to the Director (`DirectorResolver`: line three-way merge when the edits are apart, else asks both owners mine/theirs/either; disagreement keeps the live version); re-gating on live + change with a cache (harness tree hash, `workspace.treeHash`); stacked batches of small patch-safe changes gated in parallel, the passing prefix merges as one version and one live patch; live via T-20 (`liveReloadTarget`), a failed or throwing live step puts the folder back and rejects (batches retry one by one); call-outs first, no change overtaken more than 3 times; Board status lines per task (position, gate in progress via `GateInput.onGate`, ETA). `make mergequeue-test` (in `make test`): unit tests, the 4-lane / 12-change sim through the real harness, and the same on real Godot (platformer kit, real game host and LiveReload, 2 headless friends, Godot parse check as build gate, every merge converged, Ana's speed measured in the running world); screenshot `docs/screenshots/T-23/`; decision 0023 | T-23 PR |
| T-20b | M3 wave 4b: hot reload wired into the party server ([task](tasks/T-20b-live-wiring.md)). `server/app/src/live.ts` (`LiveWorlds`, one per app, `npm start` turns it on with the local game host; `BP_HOT_RELOAD=off`): every world start goes through `GameManager` `beforeStart`, so a party whose game folder has the Reload addon runs it as a tracked build (`v1`, `v2`, ...); every passed harness run of the party (plan tasks and call-outs) puts the merge into the running world (live or restart), a change that cannot go live is taken back out of the folder and fails the run; no world = queued, no error. Protocol `world` message (additive): `world.reloading`, `world.reloaded`, `world.reload_failed`; web toast (`WorldToast`), Board `World` status line and notices. Call-outs: "Fixed, take a look!" only after `world.reloaded` of the version with the fix (`worldUpdated(taskIds)`), "still being worked on" when the fix could not go live. Members-only `GET /patches/:party/:file` (game token or member/host token, 403 otherwise; 128-bit names). Required fixes: failed reload undoes the merge (`runHarness` `onMerged` and `revertOnFailure`), `onMerged` that throws is logged (merge stands), undo of a patch that adds a broken script (`rolled_back: true`), `class_name` use by an autoload takes the restart path, T-16 rollback test; plus the merge queue's live step that throws synchronously still rolls back, one queue per game (`GameQueues`), and a T-20 bug found by the new test: a restarted server listed its live patches but ran the old code (now mapped in `Reload._init`). Tests: `make live-world-test` (in `make test`: real Godot, platformer kit as the party's game, 2 friends through `/play` and `/patches`, real agents and call-out router: live change without disconnect, Fixed after reloaded, broken fix rolled back and folder put back, late joiner, restart path, world off), `server/app/tests/live.test.ts`, harness, router, queue, classify and web unit tests, 2 more real-Godot tests in `make livereload-test`; decision 0020b | T-20b PR |
| T-26 | **M3 done.** M3 integration, three friends build live end to end ([task](tasks/T-26-world-e2e.md)). Closes T-20b's three open items: the kits register the `Reload` autoload (right after `Net`); the app's harness runs go through the game's merge queue (`server/app/src/queue.ts` `queuedRunner`: each run works on `copyLive`, its diff is enqueued, a Godot parse check on the rebased files is the queue's gate, merged files are claimed for the lane, on whenever hot reload is on; `mergeQueue: false` keeps T-20b's direct path); per-party web builds (`/party-worlds/<party>/<key>/<base>/index.html`, exported per tracked build, 128-bit key per party, wait page while exporting; protocol `PartyGame.web`, web `worldLink`), so web clients on the restart path load the party's own build. Also: buddy requests ("make jumps higher") become Director-lane call-outs (`changeRequest`), call-out runs in different lanes run in parallel (`parallelLanes`), kit runs start from the party's kit (`PlayBuilder.prepare({kit})`), app wiring moved to `src/boot.ts` (`startApp`). PR 50 spot-check gaps: member-token patch route test, `forget()` waits for the party's reloads (`LiveReload.settled`, tests in `live-forget.test.ts`). Review round 1 fixes: the queue's parse gate gets Godot's class cache (from the live build, or an import when a class_name moves; valid edits of scripts that use a `class_name` were rejected) and runs Godot async (no event-loop stalls); a failed web export is not retried for 10 min, shows a failure page and Join world falls back to the image build; old web exports are pruned (newest two per party) and dropped on forget; a recreated party's agents get the game queue's callbacks; route, restart-JS and parallel-lane tests. Two integration bugs fixed (debug log D-005 `.uid` diff forced restarts, D-006 platformer web export had no level). `make world-e2e` (CI job `world-e2e` in `ci`, about 4 min locally): real Godot worlds, 3 Playwright browsers (Ana desktop host, Ben phone, Cy desktop), fake models plus a scripted lane agent: party to approved plan on `mp-platformer`, Join world, Ben's request goes live as a patch for all three without leaving, Cy's critter call-out routes to Cy's lane and says "Fixed", two lanes at once both land, a playtest round becomes next-sprint tasks, app restart brings the world back with every change and everyone within 4 px of where they stood; screenshots, video and timings uploaded, PR comment. Manual `make live-world-live` (harness-live suite `world`, under $10, never run). Timings below; decision 0026 | T-26 PR |
| T-24c | Flaky arena save test fixed and call-out guards made tests: `kits.test.ts`'s kill -9 test failed now and then with "m-sam-a sees m-sam-b's xp as saved, 1 !== 0" because the restored arena keeps playing (unseeded spawns, saws kill, xp rises before the first look). The restored arena server now gets the test-only `--ci-freeze` flag (`games/_kits/arena/kit/world.gd`: heroes frozen from spawn, enemies, gems, saws and the spawner every frame); no assertion changed (xp, kills and the exact enemy list still checked); 20 of 20 local runs pass (log in the PR). Call-outs: a screenshot that is not a real image is now refused with 400 `bad-screenshot` and no call-out (was: dropped, call-out accepted); `imageInfo()` in `server/agents/callout/src/shots.ts` checks the magic bytes and decodes the header (PNG IHDR size, depth and colour type; JPEG SOFn found by walking the markers; 1 to 16384 px). WebP is still refused by the protocol's `ScreenshotData` (JPEG or PNG only; the game sends JPEG). New `server/app/tests/callouts-guard.test.ts`: party B's member and host tokens get 403 on party A, a 1.6 MB body gets 413, three fake screenshots get 400; router tests for the header decoder and the refusal ([task](tasks/T-24c-arena-flake.md)) | T-24c PR |
| T-28 | M4 wave 1: game store in `server/gamestore/`: every user game is a bare git repo `<gamesDir>/<id>.git` with its workspace (a git worktree on `main`) at the same `<gamesDir>/<slug>/` folder the party server already used, so the Director, realize, harness, merge queue, live reload and T-16 playtest tags work unchanged and land in the store; `GameStore` create (kit or another game's tag), adopt (in place, T-16 history and `bp-v` tags kept), workspace (re-made or repaired after a volume move), commit, tag (never moved), listVersions, read, checkout of a version, soft delete to `.trash/`; safe git wrapper (no shell, no user/system config or hooks, checked ids, versions and paths); `ObjectStore` local or R2 (SigV4 over fetch, on only with the R2 keys) with web builds per version; export `GET /games/:id/export?version=&party=` (party host or member token; `git archive` of the tag without `.buildparty/`, `.godot/`, `.env`, keys; `recipe/` with `.gdignore`; README with kit attribution, credits, licenses and the asset list); harness worker copies skip `.git`; game host `projects` resolver (store game before the worlds folder); party server adopts game folders at boot, every passing harness run is a commit, games record their party and credits; `gamestore migrate` moves the studio games (on `studio/*` branches, never on main) with their history: all 8 moved in a local run and `crate-doors-4` exported and imported in Godot 4.6.3 with 0 errors. Tests: `make gamestore-test` (in `make test`: 27 unit tests, smoke and platformer exports imported headless with 0 errors), `server/app/tests/export.test.ts`, `server/gamehost/tests/projects.test.ts`; decision 0028 ([task](tasks/T-28-game-store.md)) | T-28 PR |
| T-30 | M4 wave 2: remix a published game. `server/remix/`: `createRemix` makes a new store game from the **published** tag only (`GameStore.create(fromTag)` with `remixOf {gameId, version, title, authors, chain, commit, base}`, written once, never changed: the credit chain is frozen at remix time); code, kit attribution, license files and the recipe (GameSoul, style bible, assets manifest) carry over; the remix's own credits start empty and its export README lists the chain under "Remix of" and credits only commits after the remix point. `creditChain` shows each ancestor "ok" while the same game (frozen `createdAt`) exists and is public, else "original removed" (no title, no link, makers still credited), also in the export README; remixes keep working. Only public games can be remixed (friends-only ids are guessable); the party limit is taken before the repo is made and failed requests leave no copy. License block: an asset in `assets.json` whose license forbids derivatives (CC ND, no derivatives, all rights reserved, proprietary) stops the remix with the file and reason. `remixesOf` (count of all remixes, list of public ones). `copyWorld` ("start from their world": the original's newest T-24 save into the remix party's world). "Is it published" comes through `PublishedLookup`, which is the gallery's live published version (T-29); its game page's Remix button opens the remix page (public games only). Party server (`server/app/src/remix.ts`): `GET /games/:id/remix-info`, `POST /games/:id/remix` (same limit and answer as `POST /parties`, party `gameSlug` = the remix from the start; 404 unpublished or unknown, 400 wrong version, 409 `license` or `no-world`), `GET /parties/:id/remix`. Director: `remix` option; ideate opens with the original as a Director pitch card (game link) and "Here's what this game is ... What do you want to change?"; everyone mode keeps a change when its votes (author counts yes) are above zero, tie to the host; leader mode: the leader's own changes plus the ones the leader +1s; inspire: three twists on the original; the GameSoul keeps the original's genre and mechanics after the changes and is written into the remix's folder. Web: `/remix/:gameId` (pitch, makers, credit chain, Remixes tab with the count, Remix with start fresh or from their world and the group mode, license message), lobby banner "Remixing X", remix phase line. Tests: `make remix-test` (3 generations, unpublish and delete, license block), `server/app/tests/remix.test.ts`, `server/agents/director/tests/remix.test.ts` (3 modes), `app/web/tests/unit/remix.test.tsx`, `server/app/tests/remix-gallery.test.ts` (the gallery hookup), Playwright `tests/party-e2e/remix.e2e.spec.ts` (gallery, Remix, lobby, ideate; screens 29 to 32); decision 0030 ([task](tasks/T-30-remix.md)) | T-30 PR |
| T-30b | Remix leak fixes (spot-check bugs on PRs 51/52/53). A remix repo now starts with ONE commit and no parent (`GameStore.create({ fromSnapshot })`): only what the public export of the published version holds, project files as the exact blobs and recipe files rewritten by the gallery's `scrubFile` (shared through `publicSnapshot()` and `scrubRecipe`, not copied); no history, so secrets deleted before publishing and private `.buildparty/` files never reach the remixers. `remixOf` gets `snapshotHash`; `remixOf.commit` is the remix's own first commit; `fromTag` with `remixOf` throws. Export guard: a remix's own party export scrubs recipe files at the original's paths (`remixExportGuard`, also covers older remixes). "Start from their world" uses only the save frozen with the published version (newest makers' save stored at or before `publishedAt`, frozen once in `<gamesDir>/.published-worlds/`, at publish through `mountPublishFreeze` or on first ask); none = "start fresh only". Tests: `server/remix/tests/snapshot.test.ts` (no history and no secret in any git object or file; owner export clean; newer private save never copied; no pre-publish save = fresh only), `server/app/tests/remix.test.ts` (HTTP owner export and guard; only a save from before publishing is copied; the publish-route freeze hook itself has no test yet), web unit "start fresh only"; decision 0030b ([task](tasks/T-30b-remix-snapshot.md)) | T-30b PR |
| T-31 | M4 wave 2: publish safety in `server/safety/` (mounted at `/safety`): written policy `docs/policy/content.md` (7 categories blocked at every level: sexual content involving minors, explicit sexual content, hate, harassment, targeting real people, extremism, someone else's game or brand), shown at publish time and used as the classifier's system prompt; `PublishChecks.run()` (seam agreed with T-29: `{gameId, version, title, pitch, tags, contentLevel, cover?, read, files, publisherId?}` to `{pass, issues[{field, message, category, fix}], level}`): T-06 IP guard, Haiku 5.5 text check (title, pitch, tags, recipe, scene text, script strings, SVG text) and vision check (cover, style frames, sprites), files identical to kit files skipped, content-level gate, bans, fail closed on any model failure or missing key, one classifier per publish ($0.50 cap); `relay()` for the buddy. Content levels everyone/teen/mature per party (host token), game and viewer (gallery default everyone); buddies (`ClaudeBuddyModel` `contentLevel`) and image prompts (`AssetRouter` `contentLevel`) follow the party's. Reports (account, reason plus text, one open per game, 5/h and 20/day), 3 distinct reporters auto-hide (`SAFETY_REPORT_THRESHOLD`). Admin queue `/admin` (isAdmin only): hide, restore, unpublish, ban/unban from publishing; append-only hash-chained audit log. `Auth.requireAccount` in server/auth for other routers. Web: `/admin`, `ReportButton`, `PolicyNotice` (for T-29's pages), host content-level picker on the party panel. Tests: `make safety-test` (in `make test`), `server/app/tests/safety.test.ts`, buddy and asset level tests, web `safety.test.tsx`; screenshots `docs/screenshots/T-31/`; live suite `make safety-live` (**not run yet**: no paid runs while live spend is paused); decision 0031 ([task](tasks/T-31-publish-safety.md)) | T-31 PR |
| T-29 | M4 wave 2: gallery and recipe pages. `server/gallery/` (`createGallery`, mounted by the party server with a game store): published games in the party SQLite (`gallery_games`, plays in `gallery_plays`); publish (`POST /api/gallery/:slug/publish`: host account only through T-27's `requireAccount`, a tag with a web build, title, pitch, tags, visibility private / link / public, content level, cover = newest world screenshot else style frame, or a new one through T-25), T-31's `PublishChecks` seam (stub passes until wired; 422 with issues), then freeze: the version's build copied once into the object store; unpublish (host or admin) keeps the row for credit chains; visibility switch. Gallery `GET /api/gallery` (public, live, not hidden; sort new / plays / remixes, genre, content level, search with literal `%` and `_`), game page and recipe (`GET /api/gallery/:slug[/recipe]?k=&party=`; 404 for anyone not allowed), plays once per viewer per day (`bp_viewer` cookie), remixes counted from store metas (`remixOf` or `fromTag`), fun = average T-16 score. Builds served at `/gallery-files/<slug>/<buildKey>/<version>/` sandboxed (iframe without `allow-same-origin`, CSP `sandbox`, CORS `*`; a real Godot 4.6.3 web export boots in it), covers at `/gallery-covers/`, server-rendered Open Graph and Twitter tags on `/gallery/:slug`, `/play` redirects to `/gallery`. Recipe frozen at publish from T-28's recipe allow-list plus versions and playtest scores, every string scrubbed (emails, provider keys, private keys, `token=` values, long random strings); lane owners by name. Every playtest freeze now also stores its build (`storedPreview`, the T-28 follow-up). Export `allow` hook: the published version of public games and of link games with their key; non-party downloads get recipe files scrubbed; publish refused while project text files hold a key. Review round 1 fixes: build key rotates on narrowing, hiding and unpublishing; files, frames and covers of hidden or unpublished games 404; `/play/<slug>[--v<n>]/` of published games sandboxed; plays deduped per account plus a 20-per-address daily cap; credits never show a private original's title. Web: `/gallery` (grid, search, sort, content level remembered, genre chips), `/gallery/:slug` (Play in place, credits with the remix chain and "original removed", versions, Remix when T-30 wires `remixUrl`, Download, Report when T-31 wires `report`, owner bar with share link, Recipe tab rendered as text only), `/me/publish`; links from home and My games. Tests: `make gallery-test` (store, recipe redaction, meta), `server/app/tests/gallery.test.ts` (publish, visibility matrix for 6 kinds of viewer, HTTP and HTML redaction, plays, unfurl, unpublish, covers, playtest builds), web unit `gallery.test.tsx`, Playwright `gallery.e2e.spec.ts` in `party-e2e` (seeded by `server/app/tests/gallery-e2e-seed.ts`); screenshots `docs/screenshots/T-29/`; decision 0029 ([task](tasks/T-29-gallery.md)) | T-29 PR |
| T-31b | Gallery and safety bugs proved on main `ab2fb24`, each with a test that failed there: (1) `/play/<slug>--v<n>/` served private, hidden and unpublished gallery games to anyone: now one `canView(viewer, game, version)` (`server/gallery/src/access.ts`) decides the page, recipe, plays, reports, frozen builds and `/play` (path normalised before the check; makers get the party folder, other allowed viewers the frozen build of a published version; a link game's unpublished builds stay with the party); (2) content level never enforced: viewers default to everyone, teen and mature need an account setting or a guest's confirmed session toggle (`PUT /safety/me/level {level, confirm: true}`, `bp_level` cookie), `?level=` capped, page/recipe/play 403 `{gate: "level"}`, `/play` 403, export refused; (3) host republish undid an admin takedown and auto-hide skipped "unpublished" games: `taken_down_at` flag, publish 403 `{reason: "taken-down"}` until an admin restores, auto-hide whatever the state, reporters told the gallery's real state; (4) the gallery's admin unpublish skipped the audit log: now through `safety.moderate` (one row per admin action); (5) one person with several accounts could auto-hide: reports grouped by account, device (`bp_viewer`) and network (IPv4 /24, IPv6 /48 from the trusted-proxy address), new accounts (< `SAFETY_REPORTER_MIN_AGE_HOURS`, 24) count only after playing in an older account's party, 5/h and 20/day per device and 10/h and 40/day per network, the direct report route 404s games the reporter can't see; (6) audit chain anchored: `safety_audit_head`, head logged at each change, checked at boot and `GET /safety/admin/audit/verify`; (7) build hashes recorded per version at publish, every served file checked, mismatch = 503 plus one `alert` audit row. Tests: `server/gallery/tests/access.test.ts`, `server/safety/tests/t31b.test.ts`, `server/app/tests/gallery-t31b.test.ts`; decision 0031b ([task](tasks/T-31b-gallery-safety-fixes.md)) | T-31b PR |
| T-32b | M4: session edge cases and cost visibility. `server/budget/` (new): costs per party, lane, agent and task in the party SQLite, recorded through a `withCost` scope by every `SpendMeter` and harness result; `PartyBudget` warns the host at 80%, at 100% new jobs (harness tasks, call-out fixes) wait until the host raises the budget; big builds (≥ $2 or ≥ 4 priced tasks) state a cost estimate in chat and on the meter and wait for a yes; routes `GET/POST /parties/:id/budget`, `POST /parties/:id/budget/asks/:id` (host token), one line in `server/app/src/server.ts`. Agents: mid-session join catch-up from the Board (pitch, who is here, phase, who has what, what is being built, at most 75 words) with an offer of open lanes or the playtester role; friend leaves pauses their lanes (task in flight finishes, rest parked), the Director asks the host reassign / give to / keep; solo party gets 2 Director counter-pitches and a vote (leader mode: counter-pitch idea cards); scope creep after ideate flagged with T-06 rules, smaller version or later sprint, recorded in `.buildparty/scope.json`. Web: host budget meter on the Party tab, "Jump in" catch-up card (Take a lane, Be the playtester), one-handed phone layout (tabs at the bottom, chat box above them, 44 px targets, call-out Send in reach). Tests: one scenario per spec Edge cases row (`tests/test_edge_cases.py` checks every row has a test named after it), `make budget-test`, buddy/director/producer edge-case tests, web `budget.test.tsx`, Playwright `phone.spec.ts` at 360 px; decision 0032b ([task](tasks/T-32b-edge-cases-budget.md)) | T-32b PR |
| T-40 | M5 wave 1: backups and a restore drill. `server/backup/` (new, no npm dependencies: `node:sqlite` online backup API, T-28 ObjectStore and git wrapper): every `BACKUP_EVERY_MINUTES` (default 15, 0 = off) and on shutdown the party server (`server/app/src/main.ts`, 4 lines) snapshots the party database and the world index online, bundles every game repo whose refs or `buildparty.json` changed (else reuses the last bundle) plus uncommitted workspace files, and copies world saves and thumbnails, call-out shots, playtest notes, served builds and local build objects; content-addressed blobs plus a manifest with SHA-256 and size per file, to `BACKUP_DIR` (default `<data>/backups`) or R2 when the R2 keys exist (same keys as T-28, OFF until then). Retention: hourly 48 h, daily 30 d, weekly 12 w, orphan blobs deleted (not while another backup is pending). CLI `backup run`, `list`, `prune`, `restore --at <time, latest or id> [--data] [--force]`: verifies every hash and SQLite `integrity_check` before writing anything, refuses a data dir with data unless `--force` (moves it to `.pre-restore-<time>/`), never writes through a symlinked folder, rebuilds game repos and worktrees; `BACKUP_RESTORE_AT` restores at boot before the server opens any data (the Fly procedure); a local backup is skipped under `BACKUP_MIN_FREE_MB` (200) free. `deploy/fly.toml`: `kill_timeout = 30`, backup env. `make backup-test` (in `make test`): unit tests (manifest, unchanged game not re-bundled, tampered blob refused with nothing written, live dir refused, `--at`, prune, schedule, CLI), then the drill: real `npm start` server with its schedule, parties, games, saves, interval + shutdown backups, wipe, CLI restore, server again (every party, invite and host token work), the same via `BACKUP_RESTORE_AT` at boot, restored games import in Godot 4.6.3 with 0 errors and the platformer Web-exports. `docs/ops/backup.md` (8 lines for Mike); decision 0040 ([task](tasks/T-40-backups.md)) | T-40 PR |
| T-32c | Budget accounting gaps from the T-32b spot-check closed: every model client's spend reaches the meter (T-06 question flow `ClaudeModel` wraps its SDK client in `meterClient`, `server/budget/src/spend.ts`; publish safety check calls `recordSpend`), checked by a test that walks every file importing an Anthropic SDK; spend outside a cost scope goes to the party's `unscoped` bucket or the global bucket `_global` with a warning, never dropped; admission control is estimate + spent + running estimates <= budget (a job that does not fit waits and the host is told what it needs and what is left; running jobs hold their estimate until their cost is in); `runParked()` re-estimates parked tasks and asks the host again when the per-task cost moved more than 20%. Review fixes: realize meters inside `admitted` (real cost in before the hold ends), the call-out router releases its hold, an expired hold wakes the line, and `server/app` wraps every party model in `partyScoped` (T-16 sprint and consent calls charge the party). Tests: `server/budget/tests/gaps.test.ts`, `server/agents/producer/tests/parked-estimate.test.ts`; the T-32b 100% test now expects the 3rd task to wait instead of overshooting; decision 0032c ([task](tasks/T-32c-budget-gaps.md)) | T-32c PR |
| T-32a | M4 security hardening ([task](tasks/T-32a-security.md), decision 0032a). (a) one member token per device (`bp_device` cookie): Continue on the same device replaces its token, past 5 per member the least recently used goes, never one a live connection holds; "My devices" (`GET`/`DELETE /auth/me/devices`, page `/account/devices`) signs a device out and drops its connections. (b) claiming a member seat revokes its guest tokens and returns a device token for the claiming browser (the web client stores it). (c) was T-27b. (d) the `/play` proxy checks a signed member ticket before it takes a slot or counts a player, failed attempts limited per client, ticket stripped before the game server; a half-closed client frees its slot. (e) worlds bind `127.0.0.1` (`--bind=`, Edgegap image `--bind=0.0.0.0`). (f) `POST /parties` limited per client (`clientAddress`, `TRUSTED_PROXY`). (g) call-out screenshots: 50 MB per party, resolved ones evicted oldest first, deleted 30 days after resolution (hourly sweep), 5 MB burst and 10 MB an hour per member (`server/app/src/shots.ts`). (h) `/callout-shots/` members only: a member or host token, or a signed link (rounded to 12 h, so it stays the same) that the session adds. (i) signed `/play` tickets (`server/auth/src/ticket.ts`, HMAC, 12 h, `TICKET_SECRET` or a key kept in SQLite), bound to the token they came from (revoke the token, the ticket dies) and accepted at `/play` only: `POST /parties/:id/ticket`, each member's `game` URL carries their own (reused while valid, so the world frame does not reload), and `Store.seatOf` (the one seat check for worlds, patches, export, call-outs, screenshots) refuses tickets. A revoke (claim, My devices, eviction) drops the token's live connections (4401), denies Colyseus reconnects on it, and closes its open world connections. (j) `GameStore.create` claims ids with exclusive mkdirs, `createUnique`, and the Director's `reserveSlug`. Tests: `server/app/tests/security.test.ts` (a, b, d, g, h, i), `security-proxy.test.ts` (f), `server/gamehost/tests/proxy-auth.test.ts`, the real-Godot bind test in `server/gamehost/tests/godot/godot.test.ts` (e), `server/gamestore/tests/race.test.ts` (j: 10 processes), web `devices.test.tsx`; `deploy/worlds-check.sh` checks `/play` without a ticket is 401 Follow-up (k, l, after T-31b): members' session play links carry their own ticket (`/play/<folder>/_t/<ticket>/`), so party guests without an account open builds of private and link-only games; style frames need a signed Board link or a gallery viewer, closed for hidden games (`server/app/tests/gallery-t31b.test.ts` 1c, 1d); play-link and world tickets are separate kinds. Spot-check fixes (m, n, o): a narrowing or level-raising republish rotates the build key (old `/gallery-files/` links died only on `setVisibility`), IPv6 rate limits per /64 with bounded maps, one member holds at most 4 world connections whatever tickets they use (exact signatures only; tickets without a kind refused). | T-32a PR |
| T-42 | M5 wave 1: legal and licence pages (**drafts for Mike's lawyer**). `docs/legal/`: Terms of Service, Privacy Policy (what we store: accounts, passkeys, sessions, seats, chats, game content, saves, screenshots, published games, moderation records, costs, logs, backups; retention placeholders; Anthropic and the optional image, hosting, storage, game-server, error and Discord providers as processors; no ad tracking), AI-generated content notice, Acceptable Use, Cookies (essential only); Content Policy is T-31's `docs/policy/content.md` as is; every page says "DRAFT, needs lawyer review. Not legal advice", no compliance claims, placeholders like `[Company legal name]` left visible; `docs/legal/QUESTIONS.md` lists 29 questions for the lawyer. `tools/licenses/` (plain Node): one report from `vendor/LICENSES.md`, production packages of every `package-lock.json` (294 today), `tools.json` (Godot, export templates, GUT, Rojo, Lune, Selene, StyLua, luau-lsp, Roblox terms), kit attribution and game asset manifests; `make licenses-test` (in `make test`, so in `ci`) fails on a licence not in `policy.json` or none (MPL-2.0 for tools only; reviewed exceptions: sharp's libvips LGPL, Claude Agent SDK). Web (`app/web/legal/`): `/legal`, `/legal/:page`, `/legal/licenses` (built from the same report by a Vite plugin at build time, lazy chunk, package search), footer on every page, cookie notice in the footer (OK remembered in local storage, no cookie), consent line under passkey "Save my stuff", "Licences" section on each game page from its asset manifest (recipe `assets`). Tests: `tools/licenses/test/` (13), `app/web/tests/unit/legal.test.tsx` (24), Playwright `tests/e2e/legal.spec.ts` (phone and desktop, screenshots `screenshots/T-42/`); decision 0042 ([task](tasks/T-42-legal.md)). **Mike: lawyer review of docs/legal/ before launch** | T-42 PR |
| T-39 | M5 wave 1: observability in `server/obs/` (no new dependency), mounted by one `mountObs` line in the party server: JSON log lines with `reqId` and `partyId` on every line (request context, `x-request-id` in and out; console lines bridged in production or with `BP_LOG_FORMAT=json`); redaction of secrets, tokens and emails by key and by value in logs, metric labels, error reports and the health page; `GET /metrics` (Prometheus text) for admin accounts or `Bearer $METRICS_TOKEN`, plus an optional no-auth internal port (`METRICS_PORT`, `METRICS_HOST` default 127.0.0.1): HTTP latency, requests and 5xx per route, parties stored/loaded/active, players, members, game servers by status, Board tasks by status, gate failures from the event log, model spend last hour and total by agent (T-32b `budget_costs`), hot reload durations and failures (T-20b events), process memory, event loop, uptime; `ErrorReporter` (Sentry envelope when `SENTRY_DSN`, else logs only; thrown route errors and uncaught exceptions; last 50 kept); `GET /api/admin/health` and the web page `/admin/health` (uptime, key metrics, recent errors, disk use of the data volume, database, game repos, screenshots, world saves, builds). Tests: `make obs-test` (in `make test`): redaction, text format, logger, Sentry against a mock fetch and a local mock server, disk, Express mount (401/403/200, route labels, reported errors), and a scripted party run through the real party server whose metrics and log lines are checked; web `tests/unit/health.test.tsx`; screenshots `docs/screenshots/T-39/`; decision 0039. **Optional: SENTRY_DSN** (and `METRICS_TOKEN` for a scraper) | T-39 PR |
| T-41 | M5 wave 2: one limiter in front of every route ([task](tasks/T-41-rate-limits.md), decision 0041). `RequestGuard` (`server/app/src/limits.ts`) wraps the HTTP server's `request` and `upgrade` events, so it runs before Express, Colyseus's `/matchmake` and the `/play` proxy: route classes `auth`, `write`, `read`, `static`, `upload`, `admin`, `ws`, each a token bucket per client (trusted-proxy address, IPv6 per /64) and per account or member (session account or Bearer token hash), 429 with `Retry-After`; body caps per route from `Content-Length` before a byte is read (413; no length = 411); a whole-body deadline per class (408) plus server `headersTimeout` 20 s, `requestTimeout` 120 s; loopback (dev, tests, e2e) not rate-limited unless `limitLoopback`. Party creation and remix also per IPv6 /48 (30/min) and for the whole server (120/min) (`PartyCreateLimiter`, T-32a follow-up); every limiter map bounded at 10,000 keys. WebSocket: party room limit per connection too, a connection that keeps flooding is closed 4429 with no reconnection window, 32 KB `maxPayload`; the `/play` proxy reads frame headers as bytes pass (`server/gamehost/src/wsframes.ts`): client message over 64 KB closes 1009, over 120 frames/s (burst 240) 1008. Route inventory `docs/ops/routes.md` generated from `ROUTES` (`npm run routes` in `server/app`): every HTTP route, WebSocket endpoint and party room message with class, auth, body cap and owner. `/metrics`: `bp_http_refused_total{class,status}`. Tests: `server/app/tests/routes-inventory.test.ts` (scans every `server/*/src` file: a route without an entry, a stale or shadowed entry, a stale doc, or a missing message type fails), `server/app/tests/limits.test.ts` (429 per class and per token, ws upgrades, 413/411, every protected write route 401/403 without a token, slow body 408, /48 and global, bounded maps, room flood 4429 and oversize close), `server/app/tests/limits-express.test.ts` (thousands of path spellings sent to a real Express with every route: the guard is never looser than the route that runs; paths classified by every reading: Express's own `parseurl`, WHATWG, raw), `server/gamehost/tests/proxy-messages.test.ts` | T-41 PR |
| T-24d | Game servers take who a player is from the world ticket, never from the client ([task](tasks/T-24d-ticket-identity.md), decision 0024d). Net protocol 2: the client sends its `/play` URL's signed world ticket (or the party token when it has none) and no member field; a world started by the party server's game host (env `BP_TICKET_KEY` from `ticketKey(store.sqlite)`, never an argument; `--party=<id>`) verifies the T-32a ticket itself (exact signature, kind `world`, expiry, party, member id shape) before `complete_auth`, so nothing spawns for a forged, expired, other-party, play-link or token-only join; `Net.member_of(peer_id)` / `peer_of(member)` (keyless local server `peer-<id>`, offline `local`); one connection per member (a second join drops the older peer, state carries over). Kits set `member_id` at spawn from `Net.member_of` (the `set_member_id` RPC, `--member`, `?member=` and device ids are gone; `worldLink` no longer adds `member`); mp-smoke saves each member's place (optional `places` in state 2). Game host: `setTicketKey` (local adapter only; Edgegap gets no key), the key redacted from every world log line in base64url, base64, hex and raw form, the app's `TICKET_SECRET` not inherited. Tests: `server/worlds/tests/godot/identity.test.ts` (real Godot, 3 kits + mp-smoke: bad tickets refused before spawn, two "Sam"s each claiming the other keep separate saves, a returning Sam gets their own save and leaves the other's alone, same member twice), `server/gamehost/tests/godot/tickets.test.ts` (the world refuses bad joins with no proxy check; the key is in no Web export file even when the build ran with it in the env), `local.test.ts` (env, command line, logs), GUT `test_tickets.gd`, `kit_check.py` (client claims ignored), `deploy/worlds-check.sh` (A's ticket straight to B's world: `wrong-party`); `kits.test.ts` joins with tickets | T-24d PR |
| T-26b | Party game code never sees the app's secrets ([task](tasks/T-26b-secrets.md), decision 0026b; spot-check of PR 54/64). Every Godot run on a party's game (game server, per-party web export, the merge queue's parse gate `--import`/`--check-only`, hot reload's import and `.pck` export) gets `godotEnv()` (`server/gamehost/src/godot-env.ts`): PATH, a private HOME and XDG_* folders, linked export templates, the host's `BP_GAME_*` settings for the game server, nothing else; secret-looking names refused. A lint test fails on any server Godot spawn/execFile that passes `process.env` or no env. `checkPartyProject()` refuses games that turn on editor plugins (any form), have `@tool` (files, built-in scripts in text scenes with escapes decoded), native extensions, binary scenes or resources, compiled scripts, `override.cfg`/`project.binary` or symlinks, scanning every folder with extensions in any case, before Godot opens them: the parse gate fails with plain words for the buddy, web export and hot reload refuse too (GUT vetted only in the harness's own sandboxed runs). World tickets are signed with a per-party world key (`server/auth/src/worldkey.ts`, HMAC of the ticket key and party id); the game host passes only that key (`BP_WORLD_KEY`, was the ticket key itself as `BP_TICKET_KEY`), so another party's ticket and play-link tickets now fail as `bad-signature` in the world. Also: Discord-safe invite text (host name and pitch escaped, `@everyone`/`<@id>` broken, `[ ] ( )` escaped, one line per field), call-outs from a world the party ran a moment ago are kept and every drop is counted (`window.__bpCalloutDrops`) and logged, the world probe reports every hero and critter instance and the e2e needs all to agree, a sent call-out with no sheet fails the e2e (no retry), and live changes must keep the base friends joined on. Tests: `server/app/tests/godot/secrets.test.ts` (real Godot: a `@tool` autoload and an editor plugin read the key in a raw-env `--import`, read nothing under godotEnv; the game server's autoload sees no secret; parse gate, web export and hot-reload import get only godotEnv; plugin and `@tool` games refused by all three before Godot starts), `server/gamehost/tests/godot-env.test.ts` (env, project check, lint), `server/auth/tests/worldkey.test.ts`, **Not yet closed:** game code can still read secrets through `/proc` of the party server or its SQLite file (same OS user): T-26b follow-up 0, proposed T-26c. updated T-24d tests (ticket parity, identity, gamehost tickets, `deploy/worlds-check.sh`), web unit tests (invite text, drops, probe check), `make world-e2e` | T-26b PR |
| T-26c | Party game code is isolated from the app ([task](tasks/T-26c-game-isolation.md), decision 0026c; closes T-26b follow-ups 0 and 3). One launcher, `runGodot(kind, cmd, args, opts)` in `server/sandbox`, starts every Godot run of party code (game server, per-party and gallery web exports, hot reload's import and `.pck` export, the merge queue's parse gate); the spawn lint fails on any other Godot spawn. Each run: fresh mount, PID, IPC, UTS namespaces (and an empty network namespace for export and import) built by `jail.sh` (tmpfs root, system read-only, only the run's folders at their real paths, private `/tmp`, fresh `/proc`, `pivot_root`, every capability dropped, no-new-privs, a small init that forwards TERM to the command), rlimits, a per-kind timeout, and a watchdog that kills the whole namespace past 16 processes or its memory cap; links and special files it leaves are swept before the app reads them. In the image a root supervisor (`server/sandbox/src/supervisor.ts`, started by `deploy/entrypoint.sh`) runs each one as its own uid (61001+, group `bpgame`); the app (node) keeps no capability; `/data` is 0700; compose adds `CAP_SYS_ADMIN` and `apparmor=unconfined`; Fly needs nothing. Outside the image the same jail runs in a user namespace; production refuses unisolated runs. Tests: `make sandbox-test` (real Godot: a probe autoload inside an import, an export and a game server reaches no app `/proc` entry, database, data folder, store or screenshots, writes nothing outside its folders, dials nothing from editor runs; links swept; fork bomb and memory hog killed), `deploy/isolation-check.sh` in the CI `image` job (the same through the supervisor, plus the run's uid and the real party server's /proc and database) | T-26c PR |
| T-26e | The studio harness's worker tool processes see only their workspace ([task](tasks/T-26e-harness-sandbox.md), decision 0026e, [feature page](features/harness-sandbox.md); closes T-26c follow-up 1 and, for confined runs, T-05's host-socket gap). `runSandboxed` with a filesystem policy (health checks, Genex check, playtest gate) now runs through T-26c's launcher as kind `worker`: own uid in the image (supervisor; bash and python3 allowed for this kind, toolchain roots read-only) or a user namespace on CI and dev; tmpfs root with only the workspace and output folders (rw), the toolchain (`scripts/ci`, Genex check, Godot, templates; ro), the system (ro) and the caller's tmp folder as `/tmp`; no network ever; env from an allowlist, secret-looking names refused; links and special files swept afterwards; 64-process watchdog and the caller's caps. `/proc/sys` read-only in every jail. `workerIsolation()`; `harness run` with real models exits 3 without isolation (`--allow-unisolated` ignored under `BP_WORKERS=real` or production). Tests: `tests/sandbox-jail.test.ts`, `tests/isolation-cli.test.ts`, `tests/godot/worker-jail.test.ts` (harness), `tests/worker-plan.test.ts` (sandbox), the image's `deploy/isolation-check.sh` | T-26e PR |
| T-43 | M5 wave 2: onboarding and first-run polish in `app/web` ([task](tasks/T-43-onboarding.md)). Landing page (`party/src/components/Landing.tsx`): "Make games with your friends and your AI buddies", **Start a party in 2 taps** (tap 1 opens the start sheet with the name prefilled from the last name used or a suggestion like "Pixel Fox", tap 2 "Open my lobby"; mode behind a fold), Browse games, How it works, 3 examples from the gallery (most played, topped up with built-in starters on a new server). Lobby first run: the buddy's two-sentence greeting with the three steps (client-side until the real buddy speaks), a 3-card inline tour (never a dialog; Skip or Let's go, remembered per browser in `buildparty.tourDone`), share sheet (`ShareSheet.tsx`: link + Copy, "Copy for Discord" text with the best pitch, the phone's Share menu, QR code via `qrcode-generator` 2.0.4, MIT), lone host card ("Just you so far", Go solo = start ideate + open chat). Empty states: Board with no pitches ("Tell my buddy an idea"), gallery filter with no match (Clear filters), empty gallery, My games. Error pages (`ErrorPage.tsx`, also at `/oops/<kind>`): not found (every unknown path), invite expired (404/410 invite), party full (invite `full` or the room's "party is full"), game hidden (gallery 404), server busy (429/5xx or unreachable, Try again). T-31b follow-up 2 done: the gallery and a game page ask "Show teen/mature games?" when the server caps the viewer's level (`viewerLevel` in the list, 403 `gate: "level"`), and `setViewerLevel(level, true)` sends `confirm: true` for guests. PWA: `party/public/manifest.webmanifest`, icons 192/512/maskable/apple-touch, no service worker. Tests: `tests/unit/onboarding.test.tsx` (34; also the Discord text cannot ping `@everyone`), `tests/e2e/onboarding.spec.ts` (phone and desktop: landing to a lobby with an invite link in exactly 2 counted taps; error pages and real 404/bad-invite paths; empty gallery, empty filter, the level gate and empty My games; manifest and icons; also fixed the gallery search row scrolling sideways at 360 px), existing specs moved to the 2-tap start; screenshots `docs/screenshots/T-43/` | T-43 PR |
| T-48 | Usage, not budget: players and hosts never see money ([task](tasks/T-48-usage-not-budget.md), decision 0048). The host's Party tab shows **Building this month** (`UsageMeter.tsx`: one calm bar with a percentage; near the allowance "You're close to this month's building allowance; your plan resets on <date>"; at it "Building pauses until <date>, or upgrade your plan" with a placeholder link `/account#plan`; big jobs "this is a big one, it'll take a while. Go ahead?" with Yes / Not now; "What used it" as shares per lane). Hosts have no raise control; an admin account (`isAdmin`) gets an "Admin: dollars" fold (`UsageAdmin.tsx`: spent, per lane, per agent, estimates, raise and set). Plan approval shows the tasks per lane, "Should take about N minutes" and, for the host, "Uses about X% of this month's building" from 2%. Buddy, Producer, call-out and meter lines reworded (`server/budget/src/words.ts`: reset date, build minutes); the status line is "Building this month: X% used"; buddy AGENT.md says to ask big jobs in plain words. Accounting unchanged (T-32b/c). **Strings check** `tools/strings/check.py` in `make lint` (allowlist `tools/strings/allowlist.txt`), tests `tests/test_user_strings.py` (seeded violations). Tests: `tests/unit/budget.test.tsx` (usage, admin dollars, plan approval), Playwright `tests/e2e/phone.spec.ts` (meter and plan approval at 360 px), server/budget and producer tests assert no money words in what people hear; screenshots `docs/screenshots/T-48/` (before: `docs/screenshots/T-32b/phone-budget-*`) | T-48 PR |
| T-33 | **M4 done.** M4 integration, two friend groups keep and remix end to end ([task](tasks/T-33-m4-e2e.md)). `make remix-e2e` (CI job `remix-e2e` in `ci`, about 3 min locally): the party server as `npm start` wires it (fake models, a scripted lane agent, `server/app/tests/remix-e2e/server.ts`), real Godot, 5 browsers. Mo (admin) makes an account and the server restarts with `ADMIN_ACCOUNT_IDS`; group A (Ana, Ben, desktop) save their stuff with passkeys, build on the platformer kit, playtest v1, publish publicly (checks pass); group B: Gus (phone, logged out) finds it in the gallery, plays the real Godot build in the sandboxed frame, reads the recipe, taps Remix as a guest, saves his stuff, lands in the remix party with the original's pitch; Hal joins; they keep the base, build, and Gus's "make jumps higher" goes live in the remix's world (live patch); playtest v1, Gus publishes. Asserts: B's credit chain is "Remix of <A> by Ana" with a link; B's gallery build has the change; the original counts 1 remix; B's export zip (no chat file) imports headless with 0 errors; A unpublished: B still plays, credit "original removed"; Ana, Ben and Hal (separate networks, as behind Fly's proxy) report B: hidden for a logged-out visitor and gone from the list; Mo restores it from /admin. Integration fixes (debug log D-007, D-008): party builds were T-15's dry status page, so every published game's Play opened a task list, not the game: `WebPlayBuilder` (`server/app/src/webbuild.ts`) exports the game for the web with Godot when the server has it (`GODOT`, set in the image; `BP_PLAY_BUILD` dry or web), own user and PID namespace (the server's process and its secrets out of sight), minimal environment, `prlimit` caps, process group killed at 5 min, one export at a time, log outside `/play`, a failed export keeps the last good build and reports not ok; a playtest freeze copied the page of the last plan build, so changes that went live since (requests, call-outs) were missing from the frozen and published version: `rebuiltPreview` rebuilds from the frozen tag first. `SAFETY_MODELS` picks the publish classifier's models apart from the chat's. Live variant `make remix-live` / harness-live suite `remix` (real worker for Gus's change, Haiku publish checks, under $10, manual, **never run**). Tests: `server/app/tests/webbuild.test.ts`, `tests/test_e2e.py` (job and suite); screenshots `docs/screenshots/T-33/`; decision 0033 | T-33 PR |
| T-51 | M7: lane disagreements follow the spec ([task](tasks/T-51-lane-disagreements.md), decision 0051, [feature page](features/merge-queue.md)). Two lanes change the same lines: a clean merge applies with nobody asked; otherwise both sides pause, the Director posts a conflict card ("Ben wants X, Ana wants Y", demo frames when there are any, its own pick marked), both owners are asked through their buddies; agree (or one doesn't mind): done; disagree: leader mode the leader decides (a leader who owns a side: their answer stands), everyone/inspire mode a quick group vote (tie or no votes: the Director's pick); the Director (Opus, `server/agents/director/src/conflict.ts`, rules in `agents/director/AGENT.md`) may offer a merged version as a third option. Host timeout (default 3 min): the Director's pick applies, announced, one-tap Undo (`director.undo(id, (p) => queue.restore(p))`: rebased and gated, a later friend's edit to the same file is merged or decided again, never overwritten; undone only once live; parks what it replaces). The loser is parked, never deleted (`ParkingLot`, optional folder survives restarts), its owner's buddy is offered a rework; every decision is a `DecisionRecord` for the task history. The T-23 "live version wins" path is gone: `conflict-lost` needs a decision id and a parked id, else the change goes back to its worker. Board card `app/web/party/src/components/ConflictCard.tsx` (screenshot `docs/screenshots/T-51/`, rendered from the component; unstyled beyond the base theme until UI-1). Tests: `server/mergequeue/tests/disagreements.test.ts` (10), the 4-lane sim checks records and parked losers, `server/agents/director/tests/conflict.test.ts`, `app/web/tests/unit/conflict.test.tsx`, edge-row test now leader mode. Not wired into the live party yet (T-47) | T-51 PR |
| T-24e | Join reliability and short-lived world tickets ([task](tasks/T-24e-join-reliability.md), decision 0024e; from the PR 65/66 spot-check). `Net.join` sets the client's `auth_timeout` to 15 s too (Godot's 3 s default was still on the client side: the likely "Cy" world-e2e flake), and a join that fails before it is in is tried once more on a **freshly fetched ticket**, then stops with a clear error (`Net.failure_text`, shown by the kits). Net fetches a fresh ticket right before every join and retry and never reuses one: on the web from the party page that opened the game (`?fresh=1`; `window.parent.postMessage` and BroadcastChannel `bp-ticket`; the page's `serveWorldTickets` mints through `POST /parties/:id/ticket` with its own token), natively from `--ticket-from=<url>` + `--ticket-token=`. World tickets last **2 minutes** (`WORLD_TICKET_TTL_SECONDS`; route and `game` message, renewed under a minute left), so a copied ticket cannot take a member's seat after that; play-link tickets keep 12 h; the proxy's revoke recheck looks past expiry (seats already in stay, revoked tokens still close). The web shell keeps an open world frame's URL when only its ticket changed, and matches call-outs to their world without the ticket. The `/play` proxy logs every close with a reason code (`[gamehost] /play close ... reason="auth timeout"`: bad ticket, slot full, not running, auth timeout, refused by world, peer closed, world closed, flood, too big, revoked, ...). Limiter: loopback exempt only outside production (`NODE_ENV`), and a per-IPv6-/48 bucket per class (8x per-client) next to the /64 one. Tests: `server/gamehost/tests/godot/join-retry.test.ts` (real Godot: a stalled auth recovers on one retry with a new ticket and is logged as an auth timeout; a second failure shows the error; no fresh ticket for the retry stops instead of reusing the link's), `server/gamehost/tests/proxy-close-log.test.ts`, `server/app/tests/world-tickets.test.ts` (2-minute tickets, expired replay refused while the real player stays, fresh per fetch, recheck keeps expired seats), `server/app/tests/limits-t24e.test.ts`, `server/auth/tests/world-ttl.test.ts`, `app/web/tests/unit/worldTickets.test.tsx`, GUT `test_net_util.gd` (ticket URL helpers) | T-24e PR |
| T-49 | M7: documentation is a repo rule ([task](tasks/T-49-docs-rule.md), decision [0049](decisions/0049-docs-rule.md)). `docs/README.md` indexes every doc (sub-indexes `docs/tasks/README.md`, `docs/decisions/README.md`); `tests/test_docs.py` (in `make test`, so `ci`) fails when a markdown file under `docs/` is not linked, when an index link is broken, or when a feature page lacks its 5 sections. 21 pages in `docs/features/` (the 19 shipped areas plus kits and playtest; budget is `usage.md`), `docs/architecture.md` (system map; games on Godot's WebSocket multiplayer behind `Net`, Colyseus only for the party room, decision 0018; lane disagreements today and T-51's rule), `docs/spend-log.md` (T-08b batches 1 to 6, $52.19 metered, batch 7 pending), `docs/launch.md` "Needs Mike". CLAUDE.md: standing rules (document everything, Mike always away, spend log and $180 stop, borrow first) and the stack line fixed (no Colyseus GDExtension for games). Dev reviewer `.claude/agents/reviewer.md` check 6: no docs update = REQUEST CHANGES naming the page. The in-product reviewer gate stays code-blind with no docs line (0049 says why) | T-49 PR |
| T-52 | M7: free asset catalog, library first, no keys ([task](tasks/T-52-asset-catalog.md), decision 0052, [feature page](features/assets.md)). `server/assets/catalog/`: licence classes A (CC0, OFL fonts), B (CC-BY 3.0/4.0 with a stored TASL credit line), C (Fab, Mixamo, paid, uploads: private, non-remixable, non-gallery only), X refused (NC, ND, SA, GPL art, unknown, NoAI for model edits); mirror builder for Kenney and Quaternius (pack page zip link or pinned URL), Poly Haven (API, 1k glTF and PNG maps, required attribution) and ambientCG (API v3, 1K-PNG zips) into the T-28 ObjectStore with one generic User-Agent, 250 ms politeness, URL cache and sha256 pins (`catalog.lock.json`, changed files refused); one card per asset (id, source, page, SPDX, class, author, credit, kind, tags, style tags, formats, preview, triangles or pixels, sheet frames); `npm run catalog -- build/search/stats`. `server/assets/tools/`: `search` (keyword + synonyms, Haiku 5.5 expand and re-rank when `BUILDPARTY_MODELS=live`), `get`, `import` (into `assets/library/<source>/<pack>/`, Godot `.import` for GLB/glTF/OBJ/PNG/OGG/WAV/MP3/fonts, SpriteFrames `.tres` for sheets, `library` line in `.buildparty/assets.json`, `.buildparty/credits.json`; class C refused unless private), `credits`, `ASSET_TOOL_SPECS` (not registered with the worker yet: T-54b/T-53). Router fixes from Rosebud: URL references (files flattened to white, served from `.buildparty/refs/`, OpenAI edits `image_url`), corner flood-fill background removal, "No drop shadows", blank outputs rejected, unique temp files. `agents/asset-maker/AGENT.md` is library first. Tests in `make assets-test`: fixture packs for 4 CC0 sources through the real adapters, refusals, cache and pins, search with mocked Haiku, imports, class C refusal, 6 router-fix tests, real `godot --import` of GLB, glTF, PNG sheet, OGG and WAV. **Real mirror not run yet** (this sandbox blocks the sites; runs wherever they are reachable) | T-52 PR |

## In progress

- T-08 (end to end). Done so far: the lead's plan fix (PR #10; the first
  live harness runs ended at $0 because the lead's guard denied the Agent
  SDK's `StructuredOutput` tool), and the pipeline PR: `server/e2e/`
  (`studio new "<idea>"`), `studio.yml`, `nightly.yml`, harness-live suites,
  `app/web/`, phone stretch mode for every game (decision 0008). The live
  checks are T-08b (three studio runs, nightly run, play links, M1 done):
  `studio.yml` can only be dispatched once it is on main. Needs Mike: may
  studio PRs merge on `ci` alone (repo variable `STUDIO_AUTO_MERGE`)? Until
  then a reviewer session reviews and merges each studio PR.

- T-08b (live runs). First $0 dry run of the studio workflow
  ([run 50002899643](https://github.com/Confluence-mgmt/BuildParty/actions/runs/50002899643)):
  flow, kit (`2d-grid-puzzle`), 8 fake tasks and the Web export all passed
  in under a minute, then the site build stopped: the kit's `index.pck` is
  42 MiB even gzipped, over the 25 MiB Pages file cap. Fix: a gzip over
  20 MiB ships in parts (`index.pck.gz.0`, `.1`, ...) that the shim joins.
  The nightly run (50002938552) and the flow live suite (50002941695) were
  green. After PR #12 the $0 dry run went green end to end: play link
  <https://studio-50006291091.buildparty.pages.dev/dry-crate-check/>,
  browser check passed (run 50006291091).
- First three live runs (budget $8 each, $13.78 in all plus the flow):

  | Idea | Kit | Result | Minutes | Cost | Link |
  |---|---|---|---|---|---|
  | a cozy game where you grow glowing mushrooms | `2d-rpg` | no build: every task failed at the build gate, then the kit's Web export failed (fonts not imported) | 21 | $6.54 | none |
  | a puzzle game where you push crates onto plates to open doors | `2d-grid-puzzle` | kit only: every task failed at the build gate | 18 | $3.78 | <https://studio-50008466831.buildparty.pages.dev/crate-doors/> |
  | a top-down arena shooter where you hold off a swarm of robots | `2d-vampire-survivor-roguelike` | kit only: every task failed at the build gate | 16 | $3.46 | <https://studio-50008470073.buildparty.pages.dev/robot-swarm/> |

  All 24 tasks failed at the build gate, on three different kits, so the
  untouched kits likely fail it. The run log only had the first line of each
  report and artifacts cannot be read from here. Fix: a $0 baseline (full
  build check and playtest on the untouched kit, real Godot, a free
  always-pass reviewer) before any task; a failing kit stops the run with
  the gate's log tail before any spend, and dry runs keep it. The baseline
  runs the strict `check` mode (GUT + Web export) on purpose, stricter than
  the tasks' quick `import` mode, because the run must end in a Web export.
  It works in a scratch folder that is removed; only logs, JSON and
  screenshots land in `build/studio/run/baseline/`. Failed tasks now log
  their whole report, each gate's verdict and the head of the last gate
  feedback (reason and build log, not the fixed debugger instructions).
- $0 dry runs on main after PR #18 (runs 50014075718, 50014079127,
  50014083734): all three kits fail the baseline the same way. The log has
  `confine.sh: read-only /` twice: the filesystem sandbox
  (`server/harness/src/confine.sh`) could not remount `/` read-only on the
  GitHub runner, exited 70, and Godot never ran (check.sh printed no steps,
  so only `genex-check` showed as failed). The same sandbox wraps every task
  gate, so this is likely why all 24 live tasks failed too. It works in a
  worker sandbox; CI's namespace tests skip, so it was never exercised on a
  runner. Fix in progress: confine.sh retries the remount keeping every
  per-mount flag (a flag the kernel locks in a user namespace must be kept)
  and prints the real mount error; the build log names a sandbox setup
  failure (`ERROR: sandbox setup failed ...`) and drops only the socket-scan
  noise. Dry run 50017937385 then showed the real error: `mount: /: can't
  find UUID=...`. On remount, mount(8) looked `/` up in the runner's
  `/etc/fstab` (`UUID=... /`) and could not resolve it, because the
  sandbox's `/dev` is its own tmpfs. Fix: every remount passes `-T` with an
  empty fstab. A sandbox test binds a UUID fstab over `/etc/fstab` and fails
  on the old confine.sh.
- $0 dry runs after PR #20: `2d-grid-puzzle` passes end to end (baseline,
  8 fake tasks, export, play link
  <https://studio-50020665590.buildparty.pages.dev/dry2-crates/>, run
  50020665590). `2d-vampire-survivor-roguelike` failed only on Godot's exit
  leak report (`ERROR: 1 resources still in use at exit`), printed after
  the game quits; `bp_fail_on_errors`, genex-check and the gate's error
  summary now ignore that one report (tests cover both sides). `2d-rpg`
  is broken headless on its own: its Dialogic editor plugin calls
  `get_editor_interface()` during import and the whole-project load pulls in
  Dialogic's editor scripts. Follow-up (not in T-08b): fix or retire that
  kit; until then the baseline stops it at $0.
- Second live batch (runs 50024936164, 50024940369, 50024944030): `2d-rpg`
  stopped at $0 as expected (`main.tscn` references a missing Dialogic
  `.dtl` file). `2d-vampire-survivor-roguelike` stopped at $0 because the
  playtest gate also counted the exit leak report; `errorLines` in
  `server/gates/src/playtest.ts` now skips it with the same exact rule.
- Third live batch (crate-plates run 50024940369, robot-arena-2 run
  50029843991): both baselines pass, but every task failed at the build gate
  with `usage: import.sh games/<name>` and `GENEX_CHECKED 0`: inside the
  sandbox the worker copy looked empty. confine.sh bound the /tmp worker copy
  into the private tmp (under the gate out dir in `build/`), then bound the
  out dir over itself, which hid the first bind. The baseline never saw it
  because its out dir is under /tmp too. Fix: bind writable dirs shallow
  targets first; a sandbox test with that exact layout fails on the old
  script. Spend so far this batch: crate $4.73, robots $3.36.
- Fourth live batch (crate-doors-3 run 50036292369, robot-swarm-3 run
  50036295745, about $10.08): baselines pass and tasks now reach the
  reviewer, but every playtest stayed on the kit's title menu ("no player
  node"), so nothing was accepted. Fix: the playtester now presses through
  start menus (best "Play/Start/Select" button, never Quit/Options, up to 4
  presses in the first 3 s, probes and shots shifted after it), sends the
  bound key events with each action press (the crate kit polls
  `Input.is_physical_key_pressed`), and counts a node whose script file
  starts with "player" as the player (spawned players get engine names).
  Checked locally with real Godot on both kits: robots press Play then
  Select and move about 75 px per probe; crates press Play and the robot
  moves 1 unit per probe. New gate fixture "level behind a title menu"
  (Quit listed first) must be accepted with exactly one Play press.
  Review round 1: only buttons whose label holds a start word (whole words)
  are pressed, so HUD buttons like Pause are never touched; ui_accept-style
  actions send no keys; the player is matched by name before script name and
  kept in the end report if the game frees it later (the crate kit reloads its
  level). Fixtures added: no findable player plus a Pause button (zero
  presses), a player that polls keys, a spawned player with an engine name.
  Not yet looked at: two worker build failures in batch 4 (a worker-added
  .mp3 missing from the import cache; a parse error `Visuals` not declared).
- Fifth live batch, after PR #36 (crate-doors-4 run 50047031291, 28 min,
  $5.37; robot-swarm-4 run 50047034870, 22 min, $3.95): menus now pressed
  and the player found, play links work
  (<https://studio-50047031291.buildparty.pages.dev/crate-doors-4/>,
  <https://studio-50047034870.buildparty.pages.dev/robot-swarm-4/>), but no
  task was accepted. Three causes:
  1. Every build-gate failure (crate "Visuals not declared", robots
     "Failed loading resource ...mp3str") was a task whose worker added
     `tests/`: import.sh then tries to download GUT inside the no-network
     sandbox, fails before Godot imports, and the whole-project load runs on
     an unimported project. Fix (this PR): `provideGut` copies the pinned GUT
     from a host cache into such a copy before the sandboxed check (never
     through a symlinked addons/ or addons/gut; addons/gut stays copy-only).
  2. The reviewer was asked about the title screen but only saw the game
     after the playtester's menu presses. Fix (this PR): the first screen is
     shot before the first press, goes to the reviewer first (5 images now),
     and the findings say which buttons were pressed.
  3. Not fixed, needs a re-plan (new pipeline feature, out of T-08b scope):
     the reviewer rejects mechanic tasks (push a crate onto a plate, a door
     opens, level-up cards, win screen) because 10 s of scripted and random
     input never shows them. Workers need a way to prove a mechanic, for
     example a per-task demo input script or a scene the playtester runs.
     Also: acceptance criteria that ask for log lines ("music started") can't
     pass, since the reviewer only sees error lines.
- **T-08b spend report (for Mike, 2026-12-17).** Batch 6 ran with Mike's
  OK. Live runs are paused again at $52.19 metered: no paid batch without a
  new OK.

  | Batch | Runs | Metered model spend | What it found |
  |---|---|---|---|
  | 1 | mushrooms (2d-rpg), crate-doors, robot-swarm | $13.78 | sandbox never started on GitHub runners (PR #20); $0 baseline added (PR #18) |
  | 2 | crate-plates (rpg and robot baselines stopped at $0) | $4.73 | Godot's exit leak report counted as an error (PRs #23, #28) |
  | 3 | robot-arena-2 | $3.36 | worker copy hidden by bind order (PR #33) |
  | 4 | crate-doors-3, robot-swarm-3 | $10.08 | playtests stuck on title menus (PR #36) |
  | 5 | crate-doors-4, robot-swarm-4 | $9.32 | worker-added tests broke the build gate; reviewer missed the title screen (PR #44) |
  | **Total** | 9 paid runs | **$41.27** | plus the question flow, under $1 a run and not metered (at most about $9) |

  Dry runs and baselines cost $0.
- **Sixth live batch (Mike's OK for about $27; T-08c input demos on):**

  | Idea | Kit | Result | Minutes | Cost | Link |
  |---|---|---|---|---|---|
  | crate puzzle (crate-doors-5, run 50149207286) | `2d-grid-puzzle` | **1 of 8 tasks accepted** (P-06 art pass, the first accepted task in any live run) | 39 | $6.34 | <https://studio-50149207286.buildparty.pages.dev/crate-doors-5/> |
  | fox rooftop platformer (fox-rooftops-5, run 50149213885) | `2d-brario-platformer` | 0 of 8 accepted, all past build and playtest | 26 | $4.58 | <https://studio-50149213885.buildparty.pages.dev/fox-rooftops-5/> |
  | robot swarm (robot-swarm-5, run 50149210652) | `2d-vampire-survivor-roguelike` | stopped at the $0 baseline: sandbox setup failed (exit 70), reason hidden | 2 | $0 | none |

  Batch 6 metered spend: $10.92. T-08b total: **$52.19 metered** over 11
  paid runs, plus the unmetered question flow (at most about $11). That is
  past Mike's $50 line. He approved this batch, but no more live runs
  without a new OK.

  Why tasks still fail:
  1. **Acceptance criteria the reviewer can't check.** Many criteria ask for
     log lines ("door 1 opened", "music started", a GUT test passing). The
     reviewer only sees screenshots and error lines. The planner must write
     only visible or measured criteria.
  2. **Demo expectations off by a cell or a frame.** Crate P-05 and P-07
     failed their own demo checks.
  3. **Mechanic tasks detected by wording.** Fox P-01 ("make the kit
     yours") was told to add a demo. T-08c follow-up 2 (an explicit
     `mechanic` flag from the planner) fixes this.
  4. **Strict look checks.** Exact palette colours and a pixel-art font
     were checked against the style bible.
  5. **Crate P-01 hit max_turns.**

  The robot baseline failure is fixed for diagnosis in this PR:
  - `with-display.sh` tries Xvfb 3 times, 20 s each (`BP_XVFB_WAIT`), and
    prints why each try failed.
  - After an exit 70 setup failure, the Genex load is skipped, so its
    missing-import errors no longer bury the reason. The log's last line
    names the confine.sh or with-display.sh reason.
- **Planner fix after batch 6 ($0).** Fixes causes 1 and 3 above:
  - `buildPlan` (server/flow) writes only criteria the reviewer can see:
    screenshots, the input demo's shots and checks, and errors. No log
    lines, GUT results or code checks. The audio task no longer prints
    "music started".
  - Every plan task has `mechanic` (true for the core loop, mechanics and
    win screen; false for kit, art and audio). The studio and harness pass
    it to the gates as `GateInput.mechanic`, so the word check in
    `isMechanicTask` only runs when a plan has no flag. The worker is told
    to write a demo only on mechanic tasks.
  - Tests: `server/flow/tests/outputs.test.ts` (no unseeable criteria, the
    flags), `server/e2e/tests/studio.test.ts` (flag reaches the harness),
    `server/harness/tests/harness.test.ts` (worker prompt, flag reaches
    the gates). Example plans regenerated.
  - Not changed (follow-up): the party Producer's own plans
    (server/agents/producer) still have a "music started" log criterion,
    and the party server's harness calls (server/app/src/agents.ts,
    server/agents/producer/src/adapter.ts) pass no `mechanic`, so party
    builds still use the word check.
- **T-08c done (dry), see the Done table.** Its live check ran as T-08b
  batch 6 with demos on and missed the bar (at least 2 of 3 genres approved):
  crate 1 of 8 tasks, fox 0 of 8, robots stopped at the $0 baseline. See
  "Why tasks still fail" under batch 6. T-08c follow-ups: (1) the `2d-rpg` kit is still
  broken headless; (2) done after batch 6: the planner marks mechanic
  tasks explicitly (`mechanic` on plan tasks, passed as `GateInput.mechanic`); (3) the fake studio and the party
  server's dry builds pass no task id, so they never exercise demos; (4)
  same in-process trust limit as T-07: a determined game could print fake
  `demo_*` events (duplicates and early quits are caught).
- **What blocked a green run (fixed by T-08c, dry):** the reviewer can't see mechanics.
  It rejects tasks like "push a crate onto a plate and a door opens",
  "level-up shows 3 cards" and "the win screen appears", because 10 s of
  scripted and random input never produces them. This needs a new feature,
  so it is a new task, not part of T-08b. Proposed T-08c: the worker writes a
  short demo for its task (`.buildparty/demos/<task>.json`: timed input
  presses). The playtester replays it after the normal probes and adds the
  demo's screenshots and sequence for the reviewer. The planner also writes
  only acceptance criteria that can be seen or measured, never log lines
  like "music started". Also, the `2d-rpg` kit is still broken headless, so
  the mushroom idea needs another kit or a fixed `2d-rpg`.
- **Done as batch 6 (above).** Was the recommended next batch: after T-08c lands at $0
  and the mushroom idea has a working kit (fix `2d-rpg` or pick another),
  run one $0 dry run, then the three acceptance ideas at budget $8 each.
  That is at most $24 plus about $3 for the flow, so about $27, which
  takes metered spend to about $68, past the $50 line. A cheaper check is
  crate and robots at budget $4: about $9, to about $50. Both month
  figures are metered spend only; the unmetered question flow so far may
  add up to about $9.
- The game PRs were not opened: the repo setting "Allow GitHub Actions to
  create and approve pull requests" is off (needs Mike; the play links work
  without it).

## M4: done (T-33)

`make remix-e2e` (CI job `remix-e2e`) proves the M4 promise with real Godot
builds and five browsers: a group publishes, another group finds it logged
out, plays it, reads the recipe, remixes it, changes it live, publishes with a
credit link back; the export imports headless; unpublish, reports and an admin
restore work. Models are mocked: CI spends $0. Local run Dec 17 2026: 2.9 min.

### Needs from Mike before going public

1. **Hosting token(s)**: `FLY_API_TOKEN` for the party server
   (docs/deploy.md); `EDGEGAP_TOKEN` optional for game worlds at scale; R2
   keys optional for builds off the app disk.
2. **An admin account**: sign up with a passkey on the hosted site, read the
   id on `/account`, set `ADMIN_ACCOUNT_IDS=<id>` and redeploy (the e2e does
   exactly this for its admin).
3. **Discord login credentials (optional)**: `DISCORD_CLIENT_ID` and
   `DISCORD_CLIENT_SECRET` (see "M4: what needs Mike" below).
4. **Terms of service and privacy text**: a human or legal review of the
   T-42 drafts in `docs/legal/` (a legal task, not code).
5. Before going public: a file-system sandbox for the server's Godot web
   export (see M4 follow-ups); a task for the planner, not Mike's hands.
6. OK to spend under $10 on one `harness-live` run, suite `remix` (real
   worker for the live change, real Haiku publish checks), and under $0.10
   on suite `safety` if wanted on its own.

### M4 follow-ups (from T-33)

- The Director's merged pitch can read "coins togetherwith 3 simple moves"
  (a missing space where two sentences join) and titles are cut at 34
  characters mid-word ("Moonlit Garden Run Plus Moonlit Ga"): seen on the
  gallery page.
- `SAFETY_REPORTER_MIN_AGE_HOURS=0` means 24 (`Number(x) || 24`); the e2e
  uses 0.0001. Same pattern for `SAFETY_REPORT_THRESHOLD`.
- A playtest freeze now waits for a web export (about 6 s for the platformer
  kit locally); a big game will take longer and the host sees no progress line.
- The web export runs agent-written code in its own PID namespace but with
  the server user's file access (the data folder is readable) and no memory
  cap: put it in a file-system sandbox (T-05's ProcessSandbox or bwrap)
  before going public. Hosts that refuse user namespaces log a WARNING and
  export without the PID namespace. World-e2e's
  Makefile line still turns a failed Godot install into a skip (remix-e2e
  now fails).
- Gallery builds cannot keep Godot `user://` saves (sandboxed frame, no
  storage): known since T-29, the kits still start and play alone.

## T-24e: follow-ups

1. **Shared-address lockout** (spot-check finding 7, guess-level): friends
   behind one home, school or LAN-party address share the per-client
   buckets, so one tab in a reconnect loop (auth class) can stall the others'
   ticket fetches and sign-ins. Fix idea: for requests with a valid member or
   session credential, check the per-account bucket first and give the
   address bucket extra room (for example 3x).
2. A stolen world ticket still works for up to two minutes. A one-time `jti`
   checked by the `/play` proxy would close that window.
3. When worlds move to their own origin (parked for Mike), BroadcastChannel
   no longer reaches the party page from a game **tab**; frames keep working
   (`postMessage` to the parent). The tab path then needs `window.opener`
   (drop `rel="noopener"` on Join world) or a relay.
4. A game tab whose party page was closed cannot rejoin after two minutes
   (a live patch catch-up or world restart falls back to the link's ticket,
   which has expired, and stops with "could not get a new ticket"). By
   design: reopen the world from the party page. Keep the party page open.
5. Same-origin scripts can see the broker's BroadcastChannel answers and the
   game's `window.__bpTicketAnswer` callback. Today same-origin code can read
   seat tokens anyway; revisit when worlds move to their own origin (answer
   frames by `postMessage` only, keep the callback out of `window`).
6. Party builds at `/party-worlds/...` (party-written code) are served on
   the party page's own origin with no sandbox (older than T-24e): that code
   can ask the ticket broker or read its answers, as it can already do
   anything the signed-in user can there. New task: serve party builds from
   their own origin or a sandboxed frame, as the gallery does.
7. **Cy flake:** not seen since the fix. Local `make world-e2e` passed
   (3.6 min, past the 2-minute ticket life, through the server restart); its
   `/play` close log shows only `peer closed` x3 and `world closed` x3 (the
   tabs closing at the restart): no auth timeout, no retry, no fall-back to a
   link ticket. CI's world-e2e on this PR is the next check. If Cy drops
   again, the server log line `[gamehost] /play close ... member=...` says
   why (an `auth timeout` there means the auth window is still too short).

## T-49: docs rule, notes for the next worker

- Every PR: update your area's `docs/features/<area>.md`, add your task file
  to `docs/tasks/README.md` and any decision to `docs/decisions/README.md`.
  `make test` (or `python3 -m unittest tests.test_docs`) names any doc that
  is not linked.
- A paid live run gets a row in `docs/spend-log.md`; fill in T-08b batch 7's
  metered cost there when it reports.
- T-48: rename words in `docs/features/usage.md` if needed. T-51: update
  `docs/architecture.md` "Lane disagreements". T-50: add
  `docs/features/voice.md` (same 5 sections) and fix the buddies page limit.

## T-52: asset catalog follow-ups

- Run the real mirror once where kenney.nl, quaternius.com, polyhaven.com
  and ambientcg.com are reachable (`cd server/assets && npm run catalog --
  build`), commit nothing from `data/`, and check `npm run catalog -- stats`.
  Quaternius packs without a zip link on their page need a checked
  `download` URL in `server/assets/catalog/sources.json`.
- T-52b: enforce classes at publish and remix (class C blocks publish; class
  B credit lines into the recipe and the remix chain from
  `.buildparty/credits.json`), bring-your-own uploads as class C.
- T-54b / T-53: register `ASSET_TOOL_SPECS` with the worker and the Asset
  Scout; the functions are in `server/assets/tools/index.ts`.
- UI-8: asset browser in the Party Room on top of `search` and previews.
- `recordAsset` in the router is read-modify-write: two routers writing the
  same game's manifest at the same moment can drop a line (temp files no
  longer collide; the race itself predates T-52).
- Fetcher checks only the final URL of a redirect chain for https (the
  sha256 pin limits the harm); follow redirects by hand if a source starts
  redirecting through http.

## T-41: rate limits, notes for the next worker

- **Adding a route:** add it to `ROUTES` in `server/app/src/limits.ts`
  (class, auth, owner, file, `bodyBytes` if not the class default), then
  `npm run routes` in `server/app`. `make app-test` fails until both are done.
- Limits are per machine. With more than one machine (Fly scale-out) they
  need a shared store or Fly's own limits.
- A reverse proxy on the same host needs `TRUSTED_PROXY=loopback`, or every
  client counts as loopback (T-24e: in production that is one shared,
  limited client; elsewhere loopback is not rate-limited).
- The numbers in `DEFAULT_LIMITS` are guesses for 2 to 6 friends behind one
  home address; tune them from `bp_http_refused_total` once hosted.
- Nothing needs Mike.

## M3: done (T-26)

The world e2e (`make world-e2e`, CI job `world-e2e`) proves the M3 promise
with real Godot worlds and three browsers. Models are mocked, so CI spends $0.

Request to visible change, measured from the friend's "yes" in chat until
each world shows it (server and all 3 clients, local run, Dec 17 2026):

| Change | Asked by | Server | Slowest client |
|---|---|---|---|
| "make jumps higher" (buddy request) | Ben | 18.6 s | 19.4 s |
| critter too fast (call-out) | Cy | 17.9 s | 19.0 s |
| run faster + critter slower again (two lanes at once) | Ana, Cy | 27.6 s | 27.9 s |

These are pipeline latency with a fake (scripted) worker, not what a real
worker takes. Median 19.2 s, worst 27.9 s over 9 client samples (final code after review; earlier runs: 19.4 to 22.4 s median, 29.8 to 32.4 s worst). About 8 s of each is
the scripted worker, about 9 s is the live patch
(export pack, download, reload on 3 clients); the rest is chat, routing and
the merge queue's parse gate. Real workers add their own minutes.

Costs: CI $0 (fake models, scripted lane agent). The live variant
`make live-world-live` (real workers for the 4 asked changes, $1.50 cap
each, 2 attempts) is under $10 and has never run: Mike-funded follow-up.

### Needs from Mike (M3)

1. OK to spend under $10 on one `harness-live` run, suite `world`
   (live validation of the M3 loop with real workers).
2. FLY_API_TOKEN: real hosting of the party server (docs/deploy.md).
3. EDGEGAP_TOKEN (optional): game worlds off the app machine (scale).
4. OPENAI_API_KEY or FAL_KEY (optional): real images instead of placeholders.

### M3 follow-ups (from T-26)

1. Buddy requests are spotted by a verb-first regex (`changeRequest`); a
   Haiku classifier (like T-16's consent check) would catch more.
2. The app keeps realize and playtest state in memory: after a restart the
   world and Board come back, an unfinished realize or playtest does not.
3. A live step carries one merged version (up to 3 small changes batched by
   the queue), so a failed batch is retried one by one; a whole-folder diff
   (PR 50 gap 1) can still add another lane's merged files to the same
   patch while both are in the folder. LiveReload should build from
   `req.files`.
4. "started" still announces every waiting call-out without a version check
   (PR 50 gap 3); with the queue, a done call-out is always in the folder a
   new world runs, so it is right today but unchecked.
5. A lane copies the live game only between live steps (T-23 `copyLive`),
   so a run that starts during a live patch waits up to about 9 s.
6. The world e2e does not use docker compose (decision 0026): it runs the
   same `startApp` as the image; the compose test stays `deploy/worlds-check.sh`.
7. Web exports run per tracked build (about 4-5 s); the image still builds
   `/app/worlds/<slug>` for non-party games. The kits are not built into
   the image yet (T-22 follow-up).
8. `server/app/tests/crash.test.ts` "SIGKILL then restart restores the
   Board" failed once locally (a Director status line changed between the
   snapshot and the kill), then passed 3 of 3; likely a race in the test
   already on main: compare the Board without status lines.
9. A game's merge queue serves one party at a time: another party's runs
   on that game fail ("being changed by another party") while the first
   party has a run in flight; then it may take over (T-32 still owns the
   "two parties name the same game" race: both worlds run one folder).
10. Godot runs are capped at 4 per parse-gate run only; web exports and
    other games' gates are not capped together (one app-wide semaphore).
11. CI found a web client dropped after an app restart: Godot's default
    3 s auth window ran out on a busy runner ("did not authenticate") and
    the client never retried. Net now gives 15 s (`AUTH_TIMEOUT_S`); an
    unauthenticated connection holds a /play slot that long (T-32 proxy
    follow-up), and a dropped client still has no auto-reconnect.
12. The sticky notice bar now shows the newest 2 notices (was 5): on a
    phone, live-update notices covered the playtest feedback form.
13. One local run of 4 after merging main: Cy's second call-out opened no
    sheet (the click or its message was lost; not seen in CI). T-26b: the e2e
    retries only a click the picker never sent; a sent call-out with no
    sheet fails with the probe state. The likely cause (`calloutIsOurs`
    dropping while `view.game` is briefly empty after a live change) is
    fixed: the party tab also accepts the last 3 worlds the party ran, and
    every drop is counted (`window.__bpCalloutDrops`), logged and fails the
    e2e.

## T-48: usage follow-ups

1. The allowance is still the party's meter (dollars per party), shown as
   "this month". The reset date is display only (first of next month). When
   plans exist, move the allowance to the account and reset it monthly.
2. "Upgrade your plan" links to a placeholder (`/account#plan`) until
   monetization is decided.
3. The admin fold needs an admin account signed in on the host's browser;
   the global "not attributed" bucket (T-32c follow-up 1) is still unshown.

## T-43: onboarding follow-ups

1. T-32c follow-up 1 (the global "not attributed" spend bucket shown nowhere)
   was not folded in: it needs a server read route, outside T-43's files.
   Best home: the admin health page (T-39).
2. The buddy greeting is client-side and shows only while the chat is empty;
   if the real buddy's first message should carry the three steps too, that
   is `server/agents/buddy` (T-12's greeting).
3. "Go solo" starts ideate at once; a host who wants to wait for friends
   simply does not press it. The Director already handles a one-person party.
4. The start sheet suggests a random name ("Pixel Fox") on a first visit;
   friends still type theirs on the join page (prefilled from the last one).
5. No share-text endpoint was needed: the Discord text is built in the client
   from the Board's best pitch.

## T-42: what needs Mike

1. **Lawyer review of `docs/legal/` before launch.** The Terms, Privacy
   Policy, AI notice, Acceptable Use and Cookies pages are drafts with a
   DRAFT banner on the site. Take `docs/legal/QUESTIONS.md` (29 questions:
   company name and address, minimum age and children's rules, retention,
   processors and training, remix licence, AI output ownership, takedown
   process, LGPL libvips, Anthropic SDK terms) with them. After the review:
   fill the `[placeholders]`, then one PR drops the banners.
2. Nothing else: no secrets, no paid services.

Notes for the next worker: a new production dependency with a licence not in
`tools/licenses/policy.json` fails `ci` (`make licenses-test` says which and
why). T-35: when you pin Rojo, Lune, Selene, StyLua and luau-lsp, re-check
each licence upstream and set `status` to `in use` in
`tools/licenses/tools.json`. Self-service account deletion is still missing
(the Privacy Policy says "email us" until then). Gallery owner: the
`bp_viewer` cookie (server/gallery/src/routes.ts) is set without `Secure`,
unlike `bp_session`; add it, then update docs/legal/cookies.md.

## T-39: observability, what needs Mike

- **Optional: SENTRY_DSN.** Without it errors go to the logs and the admin
  health page only. With it they also go to Sentry (`SENTRY_ENVIRONMENT`,
  `SENTRY_RELEASE` optional). Free tier is enough to start.
- Optional: `METRICS_TOKEN` (16+ characters) for a Prometheus scraper, or
  `METRICS_PORT` for an internal-only port once hosted (Fly, T-17).
- Notes for the next worker: wrap agent and harness work in
  `withLogContext({ partyId })` (server/obs) to put the party id on lines
  that do not name it; unhandled promise rejections are not reported (a
  listener would stop Node from crashing on them).

## M4: what needs Mike

Optional; accounts work without any of these.

1. **Optional from Mike: Discord app credentials to enable Discord login.**
   Make an app at <https://discord.com/developers/applications>, OAuth2,
   add the redirect `<PUBLIC_URL>/auth/oauth/discord/callback`, then set
   `DISCORD_CLIENT_ID` and `DISCORD_CLIENT_SECRET` on the party server
   (Fly secrets or the compose env). Until then the Discord button is hidden.
2. Your admin account (for T-31 moderation): sign up with a passkey, read
   your id on the account page (`/account`), and set
   `ADMIN_ACCOUNT_IDS=<id>` on the party server.
3. Guesses to confirm: sessions last 30 days; "last played" in My games is
   the newest of the party's world times (T-24) and its last Board activity;
   300 passkey ceremonies per client address per minute.
4. Follow-ups (not T-27): passkeys accept sign-in without user verification
   (`requireUserVerification: false`, for security keys without a PIN); a
   host who continues on a new device gets a member token but not a new host
   token (host-only HTTP routes such as new invites still need the first
   browser). The `trust proxy` follow-up is done for the passkey rate limit
   by T-27b (`TRUSTED_PROXY`); the party server's `POST /parties` limiter
   (`server/app/src/server.ts`) still keys on `req.ip` (one bucket behind
   Fly) and should switch to `clientAddress(req, trustedProxy)` (T-32).

## T-29: gallery follow-ups

1. T-31 is wired (T-29 merged second): publishing runs
   `server.safety.checks` (with `publisherId`), the game page's Report posts
   to `server.safety.report` with T-31's reason ids, and moderation hides and
   unpublishes through `server.gallery.control` (also `describe`). Still for
   T-30 (whoever merges second): `remixUrl` (to
   `/remix/<slug>?version=<tag>`) and
   `published: (id) => server.gallery.published(id)`; the Remix button stays
   hidden until then. Not yet used from T-31: `PolicyNotice` on the publish
   page and the account's content level (the gallery filter still keeps it
   in the browser). The per-address play cap is in memory (resets on
   restart), which is fine for one server.
2. Games played in the gallery run in a sandbox without the site's storage,
   so Godot's `user://` saves (IndexedDB) do not persist between visits. A
   separate play host (R2 public bucket or Pages) would allow it; not needed
   for M4.
3. Guesses to confirm: the viewer's content level lives in the browser until
   T-31 adds an account setting; covers default to the newest world
   thumbnail, then the newest style frame; 24 games per page.
4. The gallery-e2e build is a stand-in page (party-e2e has no Godot); a real
   Godot web export was checked by hand in the sandboxed player
   (`docs/screenshots/T-29/gallery-06-godot-smoke-sandboxed.png`).

## T-31b: follow-ups

1. DONE (T-32a follow-up k: ticket in the play link's path). Party guests without an account open playtest links in a new tab with no
   credential, so once a game is published private or link-only, or hidden,
   they get 404 on its `/play` builds (makers with accounts are fine, and so
   is everyone on a public game). Fix with T-32a's signed member ticket as a
   cookie on playtest links.
2. DONE (T-43: `LevelGate` in GalleryPages.tsx, `confirm` in net/safety.ts). Web (T-32b's area): the gallery page should show a "turn on teen/mature"
   gate on `403 {gate: "level"}`, and the guest toggle must send
   `confirm: true` (`app/web/party/src/net/safety.ts` `setViewerLevel` sends
   only `{level}`, fine for accounts, 400 for guests).
3. Guesses to confirm: 24 h minimum account age for reports to count (or a
   member seat in an older account's party), a network = IPv4 /24 or IPv6
   /48, 5 reports an hour and 20 a day per device, 10 and 40 per network.
4. Versions published before T-31b have no build hashes and are served
   unchecked; republishing records them.
5. Content level isn't checked on `/gallery-files/` and `/gallery-covers/`
   (capability URLs from the checked page). The audit head also lives in the
   database: compare the `audit head at boot` log line with the last run's.
6. Open by design (decision 0031b): a public game's never-published builds
   on `/play` (not content-checked), link `/play?k=` subresources, one aged
   host vouching for many fresh members.
7. Style frames DONE (T-32a follow-up l: signed Board link or gallery viewer). Found in review, not T-31b's files: `GET /game-files/<slug>/.buildparty/style-frames/<file>`
   (server.ts, the T-15 Board route) serves style frames of private, hidden
   and taken-down games to anyone with the slug and file name; gate it on a
   party seat or `gallery.viewable`. Hardening: forbid `--` in `GAME_ID` (an id
   ending `--v<n>` would alias another game's `/play` folder; no create path
   makes one today) and refuse upper-case `/play` folders (case-insensitive
   dev filesystems).

## T-31: publish safety, what needs Mike

1. **Mike: confirm which account is admin.** Sign up with a passkey on the
   hosted site, read your id on `/account`, set `ADMIN_ACCOUNT_IDS=<id>` on
   the party server and restart. The moderation queue is at `/admin`; until
   then reports still auto-hide games at 3 reporters, but nobody can restore
   or unpublish.
2. Live suite `make safety-live` (16 labeled texts, 1 Haiku call, well under
   $0.10) has not run: live spend is paused. Precision and recall go here
   once it runs (`build/safety-live.json`).
3. Pre-launch items (out of scope): human moderation staffing, legal terms of
   service text, and whether guests should be able to report.
4. Follow-up (T-32 candidate): pixel data embedded in a `.tscn`/`.tres`
   (`Image` or `PortableCompressedTexture2D` sub-resource) is read as text,
   not looked at by the vision check; block or rasterize it. 3D models
   (`.glb`, `.gltf`, `.fbx`) block unless they are kit copies.
5. Guesses to confirm: 3 reporters to auto-hide, 5 reports an hour and 20 a
   day per account, 48 new images and 80,000 characters per publish, $0.50
   cap per publish.
6. Done by T-29's merge (server side and Report); still open: `PolicyNotice`
   on the publish page and the account level as the gallery filter. Was: hand `GalleryControl` and `describe` to
   `createPartyServer({ moderation })`, call `server.safety.checks.run()`
   before publishing, `server.safety.report(req, res, slug)` from the report
   route, `allowedLevels(viewer)` for the filter, and show `PolicyNotice` and
   `ReportButton` (`app/web/party/src/components/Safety.tsx`).

## T-26c: follow-ups

1. **Done in T-26e** (decision 0026e): worker tool processes run in this jail
   as kind `worker`. Was: **HIGH, proposed T-26e: the harness's ProcessSandbox leaves the file
   system readable.** `server/harness/src/confine.sh` makes every mount
   read-only, not invisible, and runs as the app's uid: when the studio runs
   inside the party server (T-47's real workers), a worker's game code in a
   gate or playtest can read `/data` (the database). Route its Godot runs
   through `runGodot` (or give confine.sh the jail's allowlist root).
2. Game servers keep the host network (they serve players, on 127.0.0.1):
   one can still reach the app's own port and the internet. A network
   namespace with a relay for the /play proxy would close it (T-24e limits
   loopback meanwhile).
3. Same-party ticket minting (T-26c item 4): game servers still hold their
   party's HMAC world key; verify-only public keys come as the second T-26c PR,
   with the spot-check of PRs 67/68 finding 4: refuse world tickets whose
   expiry is past now + TTL + 60 s, and bind a host-token ticket's member id
   to the host member in `playTicket` (tests: an expired and a forged-member
   ticket).
4. Caps are rlimits plus a /proc watchdog, not cgroups. A fork bomb as root
   (dev machines running as root only: RLIMIT_NPROC does not bind root) grows
   until the watchdog's next look, a few seconds.
5. `server/e2e/src/studio.ts` (T-26b follow-up 5) still runs its export
   outside the launcher (CI only, the lint's listed exception).
6. Notes for the next worker: a sandboxed run sees only its folders, so a
   fake Godot in a test must write its notes inside the project copy or the
   env's HOME, not next to itself; `$$` is a PID in the run's own namespace
   (small and the same across runs). `BP_SANDBOX=off|userns|uid` forces a mode.

## T-26e: notes for the next worker

1. Anything a worker attempt runs goes through `runSandboxed` with a
   `filesystem` policy and lands in the jail. If a new check needs another
   read-only folder, add it to `toolchain()` in `server/harness/src/sandbox.ts`
   (and, for the image, to `BP_SANDBOX_TOOL_ROOTS`); never make it writable.
2. T-47: call `workerIsolation()` before starting real workers in a party and
   refuse with its `why`; put worker copies and harness `--out` under the
   supervisor's roots (`/tmp` or `/data/...`), not `/app/build`.
3. Worker runs have no network. A tool that needs a download (assets, GUT)
   fetches it in the harness first, as `provideGut` does.
4. Tests that spawn many processes in the jail must stay bounded: in userns
   mode the run shares the test runner's uid and the suite runs files in
   parallel (see the fork-bomb test).
5. Follow-ups from review (not blocking): a failed sweep is reported only as
   exit 70 and leaves the unreached links on disk (quarantine or re-sweep if a
   later reader ignores the exit code); `chownTree`'s chmod in the
   supervisor's `finish` is unguarded.

## T-26b: follow-ups

Note: T-33's gallery web export (`server/app/src/webbuild.ts`) now also runs
on godotEnv() and checkPartyProject() before Godot opens the copy; its own
user and PID namespace stays. The spawn lint counts any non-literal spawn in
a file that runs Godot (a `[cmd, ...argv]` wrapper hid it). The game repo's
root `.git` (worktree pointer) is allowed by the check; nothing can load from it.

0. **Done in T-26c** (decision 0026c): every run is its own uid and namespaces. Was: **HIGH, isolate game processes.** Game
   code can still read the app's secrets without its env: a script can
   `OS.execute` a shell that reads `/proc/<party server pid>/environ` or the
   SQLite file with the ticket key, because worlds and editor runs are the
   app's OS user (found by the PR 68 review, confirmed on real Godot). Run
   them as another user, or in pid + mount namespaces that hide the party
   server's /proc and data folder (like the harness's ProcessSandbox), and
   move secrets out of the party server's environment where possible.
   Decision 0026b "Not covered".
1. Low priority: rotate the `/party-worlds` key (`live.ts` web key) when a
   member is removed; today it rotates only when the party switches games,
   so a removed member keeps the build link (joining the world still needs a
   ticket).
2. The parse gate checks only changed `.gd` files; a broken `.tscn` passes
   and fails at live apply (then reverts). Fine for now (spot-check PR 54
   gap 8).
3. **Done in T-26c** for the OS user and the file system; game servers keep
   the host network (bound to 127.0.0.1), see T-26c follow-ups.
4. The editor-code check is a file scan (decision 0026b); a `@tool`
   mention in a comment or string also refuses a game. The refusal says how
   to fix it.
5. `server/e2e/src/studio.ts` (the M1 studio pipeline, not the party app)
   runs `scripts/ci/export-web.sh` on worker-written games with the full
   env and no editor-code check: route it through `godotEnv()` and
   `checkPartyProject()`.

## T-24d: follow-ups

1. Edgegap worlds get no ticket key (the adapter is off until
   `EDGEGAP_TOKEN`): they keep T-22's token check and name players
   `peer-<id>`, so kit saves there do not follow a friend across reconnects.
   Since T-26b world tickets are signed with a per-party world key
   (`Tickets.worldKey(partyId)`), so the Edgegap adapter can now pass that
   key (never the ticket key) to a deployment.
2. The ticket has no game id (one world per party binds it today). If a
   party ever runs two worlds, add a game field to world tickets.
3. **Env done in T-26b** (worlds get `godotEnv()` and their party's world
   key only). Worlds still share the app's OS user and network (T-22
   follow-up): give them their own user.
4. A world checks the ticket on join only; revoking a token closes its world
   connections through the `/play` proxy's `recheck` (T-32a), not in the world.
5. `PlayerRoster.bind` still restores a T-24b name-keyed save by the
   display name when a member has no entry yet (a migration path; at first
   bind that name is the server default "Player N"). Drop it, or use it only
   for a unique, non-default name, once old saves are gone.

## T-32a: security follow-ups

1. **Done in T-24d**: game servers check the world ticket themselves and
   take the member id from it (`Net.member_of`); clients no longer send one.
2. A world ticket is checked when the connection opens and lives 12 hours. A
   world that runs longer with no `game` update keeps old links; a reconnect
   after that needs a page reload.
3. The host token is party-wide: not device-bound, not revocable from My
   devices. Rotating it needs a host-token rotation route.
4. Optional for Mike: `TICKET_SECRET` (32+ characters) only when several
   machines serve one party database. Nothing else is needed.
5. Play links: buddy chat lines keep the plain link (a guest gets 404 on a
   private game from there; the Playtest panel link works). A tab with no
   session update for 11+ hours keeps an expiring link. Board cards made
   before this change have unsigned style-frame URLs (404 on private games).

## T-28: game store follow-ups

1. Optional from Mike: R2 keys (`R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`,
   `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`) on the party server to keep builds in
   Cloudflare R2. Without them builds stay on the data volume
   (`data/objects`); nothing is blocked.
2. Mike decides: delete the 8 `studio/*` branches in the BuildParty repo?
   They are the only copy of the T-08 studio games until a hosted server runs
   `gamestore migrate --store /data/games --repo <clone>` once (tested: all 8
   move with their history). Nothing to remove from main: they were never
   merged.
3. For T-20b / app wiring: a store game runs in a world only once its
   workspace (or version checkout) is imported (`.godot/` exists);
   `storeProjects` returns nothing before that, so the worlds folder is used.
   Import the workspace before `start` (LiveReload's `importGame` does it).
   Done in T-29: every playtest freeze stores its web build (`storedPreview`).
4. The studio (`server/e2e`, GitHub Actions) still writes new games to
   `studio/*` branches; once a server is hosted it should push into the store.
5. Export access is the party that made the game; T-29 added friends-only and
   public games (their published version) through `mountExport`'s `allow` hook. Older games of a party
   are allowed only once the party is recorded on them (`addParty`, done for
   every game made from now on).
6. Race (already on main before T-28, found in T-28's review): the
   Director's `slugFor` picks a slug, then waits on the model before the
   folder exists, so two parties naming the same game at the same moment can
   share one folder. T-28 stops the second party from being linked to the
   first one's game (no export), but its realize still edits that folder.
   Fix: reserve the slug atomically (`mkdirSync` without `recursive`, retry
   on EEXIST) and fail the realize on a store conflict (T-32 candidate).
   **Done in T-32a**: the Director's `reserveSlug` and `GameStore.create`
   claim the folder atomically; 10 concurrent creates get 10 folders.

## T-40: backups, what needs Mike

1. **Optional from Mike: R2 keys for off-site backups.** Until they exist,
   backups sit on the same Fly volume as the data (they cover bad writes and
   deletes, not a lost volume). Set `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`,
   `R2_BUCKET` and `R2_ACCOUNT_ID` as Fly secrets (the same keys T-28 uses for
   builds); backups then go to the bucket under `backups/`.
2. Local backups share the 1 GB volume. A backup is skipped under 200 MB free
   (logged); a busy database adds a full copy per backup, so watch `fly logs`
   for "skipped" and grow the volume (`fly volumes extend`) if needed.
3. Follow-ups: soft-deleted games (`.trash/`) are not backed up; one backup
   writer at a time is assumed (stop the server before `backup run` by hand);
   `node:sqlite` prints an experimental warning on Node 22 in server logs; the
   T-44 launch checklist should include "run a restore once on Fly".

## T-32b: follow-ups

1. Done by T-51: owners, then the leader or a vote, timeout with undo, the
   loser parked (see "T-51: follow-ups").
2. Live world crashes: the world restarts on the same version and ticket and
   players can join again, but the game client does not reconnect by itself
   yet (netcode auto-reconnect, T-20 follow-up).
3. Mobile only: voice input is still "voice later".
4. Cost estimates come before big builds; image jobs are charged after the
   fact (Art Director `assets.json`), not estimated first, and implement-phase
   `AssetRouter` jobs and the T-16 sprint model (Opus, called from
   `server/app/src/agents.ts`) run without a `withCost` scope. Since T-32c
   every party model (sprint, consent, call-out drafts, ...) is wrapped in
   `partyScoped`, so calls made outside a scope charge the party. Fix: wrap those calls in `withCost` (needs a line
   in `server/app`) and add an estimate step for image batches.
5. Guessed constants: $1 per live harness task until a party has 2 recorded,
   big job at $2 or 4 tasks, 80% warning. A raised budget is not written back
   to the Board's `party.budgetUsd` (protocol field), so other clients show the
   old number; the meter (host only) is right.
6. The meter polls every 4 s; a protocol `budget` message would make it live.

## T-51: follow-ups

1. **Wire it into the live party (T-47).** `server/app/src/queue.ts` makes
   the queue without a Director, so a real party's clash still goes back to
   the worker. Plug in `DirectorResolver` with the hooks listed in
   `docs/features/merge-queue.md`: a buddy question type for owners
   (mine/theirs/either/merged), the leader's pick, the Board vote session
   (UI-3 hidden votes), `ClaudeConflictRecommender` with the party meter,
   T-08c demo frames, a `ParkingLot` folder per party under the data dir,
   the task history for the recipe page, and the host timeout setting.
2. **Board protocol card.** `ConflictCard.tsx` renders the server's
   `ConflictCardView`, but the protocol has no conflict card message yet
   (packages/protocol); add it with the wiring, then mount the card in the
   Board panel (after UI-1's restyle).
3. The queue now waits at least the host's timeout plus a minute; a case
   whose change was superseded mid-way still records its decision (harmless,
   the parked copy is kept).
4. A clash with 2 or more other lanes at once still goes back to the worker
   (no single pair to ask).

## T-32c: follow-ups

1. The global bucket (`budgets.party("_global")`) is counted but not shown
   anywhere; an admin view or a log line per day would make it visible.
2. Image jobs (AssetRouter) are charged from `assets.json` after the fact,
   not estimated before (T-32b follow-up 4).
3. Test gaps from the review: no call-out router test that its budget hold
   is released (fix ran, threw, or `setTaskStatus` failed); the hold-expiry
   timer (`armExpiry`) is not exercised with mocked timers; no server/app test
   that `scopedModels` charges a sprint or consent call to the party.
4. The `_global` cost list in memory grows while the server runs (small
   amounts); trim it or show it with follow-up 1.

## T-30: remix follow-ups

1. Done (T-30 merged after T-29): with no `remix.published` of its own,
   `createPartyServer` asks the gallery (`gallery.published`: live, not
   hidden), and the gallery's Remix button goes to
   `/remix/<slug>?version=<v>`, shown only for public, live, shown games
   (link games can't be remixed). `FilePublications` is kept for unit tests
   only. Tests: `server/app/tests/remix-gallery.test.ts`; the remix e2e now
   starts on the gallery page (seed `server/app/tests/remix-e2e-seed.ts`).
   Still open: the gallery counts remixes itself (`remixCounts`, all
   remixes) while the remix page lists only public ones; both match today.
   Also open: a link-only ancestor shows as "a friends' game" on the
   gallery's Credits but as "original removed" in the remix banner and the
   export README (both hide the title); pick one rule in 0030. The export
   README now hides a removed original's title, id and version too (as 0030
   says) and a remix no longer prints "Made from <original id>".
2. Publishing should freeze the chain shown: it already is frozen in
   `GameMeta.remixOf`; T-29 only needs to read it.
3. The remix count scans every game's meta; add an index if the gallery
   grows past a few thousand games.
4. Done in T-30b: "start from their world" takes only the save frozen with
   the published version (decision 0030b). Open: a publish flow that lets
   the makers pick which world to publish (today: their newest save before
   publishing). T-30b review follow-ups: (a) remixes made before T-30b
   still hold the original's full history in their repos on the server (the
   export guard covers downloads only): a one-off migration should rewrite
   every `remixOf` repo into a single snapshot commit; (b) a test for
   `mountPublishFreeze` through the gallery publish route; (c) snapshots copy
   symlinks as is (any game can commit one): drop links that point outside
   the repo.
5. T-31: a game taken down should also be unpublished in the lookup, so its
   remixes show "original removed" (no title).
6. A game with no `buildparty.json` (legacy repos only) reports `createdAt`
   from the repo folder's time, which can change; a remix of one may later
   read "original removed". Fix: write the meta file on first read.
7. `remix.genre` is matched by `genreFor`; a GameSoul genre label it doesn't
   know lets a winning change pick the genre. Map it to a known genre id at
   remix time if that shows up.

## M2: what needs Mike

M2 works end to end without any of these; each is optional or a test run.

1. **Run the live suites once** (Actions, harness-live, pick a suite; each
   skips without the key): `party` (three friends, every agent real, under
   $5), `director` (under $2), `buddy` (under $1), `producer` (under $1).
   None has run yet, so live prompts are untested.
2. **Play it with friends:** `docker compose up` (or `make app`), open
   `http://localhost:2567`, share the invite link. Builds are dry (see 5).
3. `FLY_API_TOKEN` (optional): hosted party server on Fly (`docs/deploy.md`).
4. `OPENAI_API_KEY` or `FAL_KEY` (optional): real style frame pictures
   instead of placeholders (about $0.10 a party).
5. Decide when parties get real builds: today the play link is a dry build
   page (fake harness on a stand-in kit). The real build (kit, gates, Web
   export, hosted link per party) is M3 work (T-22 server manager).
6. Repo setting "Allow GitHub Actions to create and approve pull requests"
   (from T-08b; studio game PRs).
7. Guesses to confirm or change: buddy share 25% of the party budget (floor
   $0.25 each), Director and Producer 10% each (floor $1), assets 5%;
   waits 5 min pitches, 3 min votes, 5 min review, 60 s per realize
   question; T-16: 3 min for playtest answers, the next sprint's Opus share
   5% (floor $0.50), $0.10 per party for the "OK to share?" reader; a sent
   back sprint is re-posted unchanged (the group talks it over).
8. T-16 follow-ups: frozen playtest versions are served by the party server
   (`/play/<slug>--v<n>/`), not Cloudflare Pages (the server has no Pages
   credentials; T-22 hosting can add it behind `PreviewDeployer`); builds
   are still dry, so a frozen version is the dry play page; a rollback
   restores the game's files but leaves the Board's done tasks as they are;
   the T-12 regex reads "yes 👎" as a clear yes (strips emoji); after a
   rollback drops a pending sprint, `RealizeSession.plan` and `plan.json`
   still hold that sprint's revision (harmless: the next sprint bumps it);
   the rollback refusals while a plan is approved or building have no
   direct test yet.
9. T-15b done (see the Done table). Follow-up: Opus's brief polish in
   `server/flow` (T-06) could still write a parked add-on into the pitch; a
   guard there needs a flow task.

**M3 live world: done** (T-26, see "M3: done" below).

## Next (M0 and M1)

| Wave | Task | Runs | Depends on |
|---|---|---|---|
| 2 | [T-02 Godot headless CI](tasks/T-02-godot-ci.md) | done | T-01 |
| 2 | [T-03 Vendor Summer skills, templates and Genex Godot plugin](tasks/T-03-vendor.md) | done | T-01 |
| 3 | [T-04 Hosted web preview per merge](tasks/T-04-preview.md) | done (with [T-04b](tasks/T-04b-preview-deploy-proof.md)) | T-02 |
| 3 | [T-05 Agent harness](tasks/T-05-harness.md) | done (live test: workflow active, first run after T-05b merges) | T-02, T-03 |
| 3 | [T-05b CI follow-ups](tasks/T-05b-ci-followups.md) | done | T-02, T-05 |
| 4 | [T-06 Solo question flow writing GameSoul.md](tasks/T-06-question-flow.md) | done (live model test waits on API key) | T-03, T-05 |
| 4 | [T-07 Reviewer and playtester gates](tasks/T-07-gates.md) | done (live reviewer check waits on the API key) | T-02, T-05 |
| 5 | [T-08 End to end: idea to hosted playable game](tasks/T-08-e2e.md) | alone | T-04, T-06, T-07 |
| 5 | [T-08b Live studio runs and the M1 sign-off](tasks/T-08b-live-runs.md) | after T-08 | T-08 |

M1 is done when Mike opens a hosted link on his phone and plays a game made
from one sentence.

## Play links

- Production (main): **<https://buildparty.pages.dev/>** (smoke game:
  <https://buildparty.pages.dev/smoke/>). Redeployed on every merge to main.
- PR previews: `https://pr-<number>.buildparty.pages.dev/`, posted as a
  comment on each PR (first proven on the T-04b PR,
  <https://pr-6.buildparty.pages.dev/smoke/>).

## Notes for the next worker

- **Remix (T-30).** `server/remix/README.md`, decision 0030. `remixOf` in
  a game's `buildparty.json` is write-once (the credit chain); a remix party
  has its `gameSlug` from creation and the Director reads `remixOf` when
  ideate starts (`DirectorOptions.remix`).
  T-30b (decision 0030b): never make a remix with `fromTag`; use
  `createRemix` (one scrubbed snapshot commit, no history). Worlds for
  remixes come only from `PublishedWorlds` (frozen at publish).
- **Hot reload in the party (T-20b).** Decision 0020b. `LiveWorlds` in
  `server/app/src/live.ts`; `createPartyServer(config, { live })` and
  `partyAgents({ live })` take the same instance, and the local game host
  gets `reload: live.hook()` (see `boot.ts`). T-26 closed (1) to (3)
  below (kits register Reload, the app's runs use the merge queue, per-party
  web builds at `/party-worlds/`); the rest still stands. For T-26 and later:
  (1) register the Reload addon in the kits (`sync_reload.py --register`)
  so every studio game hot reloads; (2) run the app's harness with the merge
  queue (`queues.get(slug, ...)` with `live: live.liveTarget(partyId)`)
  once it runs in-process; (3) web clients on the restart path reload into
  the image's build, so per-party web builds are needed; (4) a world started
  again after a stop gets a new token, so its players join again from the
  party (the reload overlay says so); (5) the app's T-16 rollback does not
  call `apply()` yet. Test gotchas: world messages reach a client a moment
  after the harness run returns (wait for them); a restarted server maps its
  live patches in `Reload._init`, not `_ready` (Godot loads the main scene
  before any autoload's `_ready`).
- **Game store (T-28).** `server/gamestore/README.md`, decision 0028. A game
  folder under the party server's `gamesDir` is a git worktree of
  `<slug>.git`: commit and tag there (the store sees it at once); never copy
  its `.git` file around (the harness skips it). Use `store.checkout(id,
  version)` for a read-only version, `exportGame` for a zip. New code that
  makes a game should call `GameStore.create` or `adopt`, then `addParty`.

- **Merge queue (T-23).** `server/mergequeue/README.md`, decision 0023.
  Throughput, `make mergequeue-test` on real Godot (4 cores, 2 headless
  friends, 4 lanes x 3 changes, workers simulated at 0.3 to 0.9 s, build gate
  = Godot parse check, playtest and reviewer mocked): 10 merged + 2 not merged
  in 29.6 to 31.8 s, 6 live updates (4 stacked batches of 2), 12 gate runs,
  average live patch 4.0 to 4.4 s, every view converged within 0.2 s of the
  patch: **about 1,100 to 1,200 merged changes per hour** for the queue
  itself. A real party is bounded by its workers and the real gates (minutes
  per change), not the queue: batching cuts live updates to about half the
  merges. CI prints `build/mergequeue/throughput.json`.

  Follow-ups: (1) T-20b wired hot reload into `server/app` without the
  queue (the app's harness runs are child processes, so `submit` cannot be
  passed yet); `LiveWorlds.queues` (`GameQueues`, one queue per game, T-20b)
  and `LiveWorlds.liveTarget(partyId)` are ready for it. Still to do: harness runs with `submit: harnessSubmit(...)`,
  `live: liveReloadTarget(lr, partyId)`, `claims` from the Board,
  `onView`/`onOutcome` posting `boardLines`/`outcomeLine` status lines,
  `onMerged` calling `agents.callouts.worldUpdated()` (so call-outs' "Fixed"
  waits for the world, T-20 follow-up 8), and call-out tasks enqueued with
  `kind: "callout"`. (2) The Director's `ask` must go through the owner's
  buddy (T-12) and the Director agent (T-13): no message type for "which
  version wins?" exists yet; the 10 min answer timeout and the tie-break
  (live version stays) are guesses. (3) The web Board shows status lines
  only; a queue panel (position, ETA, gate) needs a typed protocol field.
  (4) Stacked candidates are full folder copies (fine for kits; per-game git
  worktrees with T-28). (5) `merge3` is line-based and conservative (adjacent
  lines clash); scenes (`.tscn`) merge as text, which can be wrong for
  node-id clashes: the re-gate catches build breaks, not every logic clash.
  (6) Queue state lives in memory: a server restart drops queued changes
  (their harness runs fail and are retried by the caller). (7) With T-20b
  (coordinator note): the queue already rolls the folder back when a live
  step fails or throws, so a broken file is never resent with later changes.

- **Hot reload (T-20).** `server/livereload/README.md`,
  `games/_shared/reload/README.md`, decision 0020. Measured in
  `make livereload-test` locally (4 cores; CI prints `timings.json`):

  | Path | From apply() to every client updated | Of that: building |
  |---|---|---|
  | live patch (2 clients) | 5.2 s | 4.7 s (`--export-pack`, patch and undo in parallel) |
  | live patch, one client's download fails and it reconnects (3 clients) | 5.4 s | |
  | restart (autoload change, 3 clients back on the new build) | 2.2 s | 0.06 s copy (already imported) |
  | broken patch, rolled back on the server | 4.5 s | |
  | restart to a build that crashes at start, back on the old one | 1.2 s | |

  A friend who joins on the current version while a patch is being prepared
  is sent to catch up before the swap (its own Godot test, 8 tests in all).

  Follow-ups: (1) **done in T-20b** (`server/app/src/live.ts`, decision
  0020b): a `LiveWorlds` per app, `/patches/` members only, worlds of a
  party's own reloadable game tracked at start, every passed harness run
  goes live. Studio builds are still dry, so in production a world only
  hot reloads once the party's game folder has the Reload addon (see 2).
  (2) Register the
  Reload addon in the kits (`sync_reload.py games/_kits/<kit> --register`,
  plus the kit contract's autoload list in `tests/games/test_kits.py`); only
  the test's kit copy has it today (the test passes on main with T-24b's
  member-keyed players and Persist). (3) Web
  clients: the patch URL is resolved on the page's origin and the restart
  path reloads the page, which serves the image's build: per-party web builds
  are needed for restart-path changes to reach web players. (4) T-16 rollback
  can call `apply()` with the older build's folder (same diff, live or
  restart); not wired. (5) A failed reload's line in the failure log is not
  yet turned into a `docs/debug-log.md` row (rows need a verified fix).
  (6) Changing a file an autoload loaded in `_ready` (the kit's music) is
  classified live but the autoload keeps the old one until a restart.
  (7) Wiring callers must start a tracked party's world with
  `lr.version(partyId).base` (the app starts worlds as "main" today).
  (8) **done in T-20b**: the router has `waitForWorld` with hot reload
  wired, `worldUpdated(taskIds)` on `world.reloaded`, `worldUpdated()` on a
  world start. (4) T-16 rollback is tested at the LiveReload level (apply()
  with the older folder is a live patch everyone converges on); the app's
  rollback button still does not call it. (9) A failed undo or a timed-out
  patch request marks the world's version unknown: the next change restarts.

- **Call-outs (T-21).** `server/agents/callout/README.md`, decision 0021.
  `PartyAgents.callouts` is the party's `CalloutRouter`. For T-20 (hot
  reload): pass `waitForWorld: true` and call `agents.callouts.worldUpdated()`
  after a live reload lands, so "Fixed, take a look!" waits for the world
  instead of the merge. Follow-ups: the desktop shell has no listener for
  `--callout-ws` yet (web only); call-out tasks run one at a time through the
  harness; `todo` call-out tasks after a server restart wait for the next
  `kick()` (a build or a new call-out); the 5% budget share, rate limit
  (1 per 3 s, burst 3) and 3 waiting call-outs per member are guesses; picker
  runs only in kits (other games need `sync_callout.py` and a `Callout` node).
  Security follow-up: worlds run on the app's own origin, so agent-written
  game code can reach the party page (also true of T-22's Join world tab);
  serve `/worlds/` from a separate origin, then sandbox the "Play here" frame.
  Test gaps from review: no server test drives the build/call-out lock
  (`calloutRun`) or the per-token body limiter; a timed-out model call is not
  aborted (pass an `AbortSignal`).

- **Game worlds (T-22).** `server/gamehost/README.md`, decision 0022. The
  party server owns one `GameManager` (`createPartyServer(config, {games})`,
  default from the environment). A member sends `join-world`; everyone gets
  `game` messages (`status`, `url` = `/play/<partyId>`, `token`, `players`).
  The web build of a world is `/worlds/<slug>/index.html?server=<ws url>&token=<token>`
  (`app/web/party/src/lib/world.ts`). The world is the party's `gameSlug`,
  else `BP_DEFAULT_WORLD` (mp-smoke). For T-20 (hot reload): call
  `manager.start({partyId, gameSlug, version})` with a new version to swap the
  whole world (new token), or keep the process and send the patch through the
  game; `/app/worlds/<slug>/project` is where the image keeps the imported
  game, so a built game from the studio must land there (or set
  `BP_WORLDS_DIR`). T-24 is wired: `main.ts` passes the `WorldStore` to the
  local host (each launch runs in a world session: save args, collect, save
  and quit on stop, notices to the Board) and `worldLauncher` (in
  `server/app/src/game.ts`) to `worldsRouter`: Continue starts the world's
  game unless another game is running (only the host switches, via Join
  world; `GameManager.startIfIdle`); Restore restarts a running world of that
  game (`restart(..., onlyGame)`, queued with starts so a game switch can't be
  undone), and a failed restart warns the party. Games without the save addon
  get SIGTERM 3 s after the quit request (`saveGraceMs`; follow-up: skip the
  early SIGTERM for games whose session shows the save addon). A Stop during a
  restore restart wins. Any `games/<slug>/` with the Net addon is
  built into the image by `deploy/build-worlds.sh` (import must be
  error-free); T-19's kits live in `games/_kits/` and are not built in yet
  (follow-up: build a party's game from its kit, T-20/T-26). Follow-ups: Edgegap was never run live (no
  token; app-version field names are from the docs); on Edgegap idle stop
  does not apply (no proxy, so no player counts); the CPU cap kills rather
  than throttles; the local token is on the Godot command line (let Net read
  `BP_GAME_TOKEN` from the environment instead); game servers share the app's user (the worker-sandbox
  security follow-up from 0004 applies to game code too); all caps are
  guesses (decision 0022). Note: `/play/` is shared with T-15's play links:
  plain HTTP GETs under `/play/<slug>/` are T-15's static builds, WebSocket
  upgrades under `/play/<partyId>` go to the party's world.
- **Origin behind a proxy (T-27b).** Anything that builds an absolute URL or
  checks an Origin should use `PUBLIC_URL` (required in production) and, for
  client addresses, `clientAddress(req, trustedProxy)` from
  `server/auth/src/origin.ts`, never `req.protocol`, `req.ip` or a raw
  `X-Forwarded-*` header. Express `trust proxy` is still off on purpose. The
  party server's invite links (`server/app/src/server.ts`) already prefer
  `PUBLIC_URL`; their dev fallback still reads the Host header, which is fine
  now that production cannot start without `PUBLIC_URL`. T-32: skip fix 6c.

- **Worlds (T-24).** `server/worlds/README.md`, `games/_shared/persist/README.md`,
  decision 0024. For T-22: wrap each game server in `worlds.session(partyId,
  gameSlug, { gameVersion })`: append `session.args()` to the server's user
  args, `session.attach(child)`, `await session.stop(child)` on idle or
  shutdown, restart after a restore = old session's `stop`, then a new
  `worlds.session(...)`, forward `session.on("notice")` to the Board, and pass a
  `launcher` to `worldsRouter` in `server/app/src/main.ts` (Continue answers
  503 until then). For T-19: every kit needs a WorldState node in the group
  `bp_world_state` plus `python3 scripts/game/sync_persist.py games/_kits/<kit>`
  and the `Persist` autoload after `Net`; `tests/games/test_persist_copies.py`
  checks games that have the copy. For T-20: `Persist`'s helper
  (`persist.gd` snapshot and restore) is the hot-reload snapshot too.
- **Worlds follow-ups (not done in T-24).** Kit round trips: done in T-24b. No client uploads a
  thumbnail yet (T-20 or T-26: upload a canvas snapshot when a player leaves);
  the list shows the game's first letter until then. Autosave 30 s, keep 10
  and the 512 KiB thumbnail cap are guesses. Saves are not tied to a party
  member, so a restore can't say who was there. (Done in T-22: a failed restart after a restore raises a party notice.) `worlds.db` has no column migrations yet (fine while no deployed data exists).
- **M2 wiring (T-15).** `server/app/src/agents.ts` is the one place the
  agents meet the room: `PartyAgents` implements `BuddyGateway` (Board
  events in a serial chain after each action, `routes()` decides which
  client messages it owns, `session()` is the per-party `session` message).
  Follow-ups: (1) the realize session lives in memory: after a server
  restart in realize the party is stuck (session stage `idle`, no
  questions, no build) until the host starts ideate again; fix by
  restarting realize from `games/<slug>/.buildparty/GameSoul.md` in
  `attach()` (`ideateFromGameDir` exists). (1b) A second ideate in the same
  party starts a fresh round (old plan and play link dropped, tested), but
  the Director sees the old cards and may pick a winner at once: T-16
  should clear or archive the last game's cards. (1c) A failed build has no
  retry button; the host must start a new round. (2) The play link is a
  dry build: swap `DryPlayBuilder` for a real builder (kit, gates, export).
  (3) Live spend is capped per agent but not shown to the host yet.
  (4) The fake Director titles every merge alike; the e2e picks the merged
  card by id. (5) Chat is limited to one buddy message every 2 s (burst 3);
  the client shows the server's notice but keeps "typing" until the next
  reply.
- **Assets (T-25).** `server/assets/README.md`, decision 0025. For T-15:
  pass `frames: new AssetStyleFrames({ router, gameDir })` to
  `RealizeSession` (router = `new AssetRouter({ gameDir, budget })`), serve
  the game folder's `.buildparty/style-frames/` over HTTP and set
  `BP_ASSET_BASE_URL` (default `http://localhost:2567/game-files/<game>/`)
  so the Board's image cards load, add `server/assets` to
  `deploy/build-app.sh`, and carve the image budget from the host's party
  budget (default $1, `BP_ASSET_BUDGET_USD`, a guess). Workers make images
  with `server/assets/bin/assets.mjs generate --game games/<slug> --kind
  sprite --prompt "..."`; without keys they get placeholders, so nothing
  blocks. Needs from Mike (optional): OPENAI_API_KEY or FAL_KEY as repo
  secrets, then run harness-live with suite `assets` (under $0.10) to see 3
  real frames. Follow-ups: OpenAI per-image cost is a guess until a live run
  (`OPENAI_IMAGE_COST_USD` overrides); corner-colour key-out only handles flat
  backgrounds (a matting model if busy backgrounds show up); provider order
  per kind is a guess.

- **Realize together (T-14).** `server/agents/producer/README.md`. T-15
  wires `RealizeSession` into the PartyRoom: build it with the room's
  `PartyLink` once the Director (T-13) picks the idea (`ideate.pitch` = the
  winning card), route votes and locks from buddy chat or client buttons,
  call `tick()` every second, call `onMemberLeft` after `leave`, map the
  client's `approve-plan` to `approve` (the protocol has no reject message
  yet: T-15 adds one or routes "send it back because..." through the buddy),
  and pass a harness runner built on the T-07 gates (like `server/e2e`).
  Follow-ups: register `make producer-live` as a `harness-live.yml` suite
  (needs `.github/`); T-06's players question still parks online play as
  Later, so a party game's brief says 1 player until online play exists;
  retired plan revisions show as `failed` tasks on the Board (no delete
  action); style frame images are M3.
- Required status check is named `ci` (the last job in
  `.github/workflows/ci.yml`). Add new jobs to its `needs:` list.
- The guard hook (`.claude/hooks/guard.py`) blocks pushes to main, force
  pushes, deleting tests, secrets files, and edits to `vendor/` and
  `.github/` unless your task file has an "Allowed protected paths" line.
  It finds your task from `$BP_TASK`, a `T-xx` in the branch name, or
  `.claude/current-task`.
- Branch protection on main: see "Repo settings" below.
- Godot (T-02): pinned to 4.6.3 with GUT 9.6.1
  (`docs/decisions/0002-godot-version.md`). Any `games/<name>/` with a
  `project.godot` is picked up by CI automatically: it must use the GL
  Compatibility renderer and have a "Web" export preset with
  `variant/thread_support=false` (copy `games/smoke/export_presets.cfg`).
  GUT tests go in `games/<name>/tests/test_*.gd`. Run
  `scripts/ci/check.sh games/<name>` locally; outputs land in
  `build/ci/<name>/` (web build, junit.xml, screenshot.png, logs).
- The screenshot job posts or updates one PR comment per game with a link to
  the PNG artifact, and prints the PNG as base64 in its log (decode it to
  look without artifact access). Inline images need hosting (T-04).
- Keep `games/smoke/`: with no game folders the CI matrix is empty and the
  Godot jobs error, which turns `ci` red.
- Previews (T-04): `.github/workflows/preview.yml` is separate from `ci.yml`
  and is not part of the `ci` gate. Every run builds the site and opens each
  game in headless Chromium from a local server (`site` job, screenshots as
  base64 in its log); with the Cloudflare secrets it also deploys and checks
  the live URL. New games under `games/` are picked up automatically. The
  workflow cannot push to main, so the production link above is written by
  hand. Single-threaded exports only; COOP/COEP switch in decision 0005.
- **Phone fit (T-08, done).** Every `games/*/project.godot` needs a stretch
  mode (`canvas_items` or `viewport`, aspect `expand`), GL Compatibility and
  the single-threaded Web preset: `tests/games/test_project_settings.py`
  fails otherwise. `scripts/game/normalize.py games/<name>` fixes a copied
  kit (the studio runs it). Not done: asserting rendered pixels fill the
  phone canvas in `browser_check.mjs`.
- **Studio (T-08).** `server/e2e/` README; Actions, studio, Run workflow
  with one sentence. A studio PR is opened by the Actions token, which
  starts no workflows: the run dispatches `ci` on the branch (ci.yml has
  `workflow_dispatch`), and production picks the game up in `nightly.yml`
  (preview.yml is reusable). Needs "Allow GitHub Actions to create and
  approve pull requests" in repo settings, or the run prints a compare link.
  `harness-live.yml` now has a `suite` input (flow, gates, harness, all;
  default flow, the cheapest).
- Game folders other than the top-level `games/README.md` are skipped by
  markdownlint and yamllint: kit text and generated briefs are not repo docs.
- Follow-ups from T-02 review: done. GUT 9.6.1 (MIT) row added to
  `vendor/LICENSES.md` by T-03; SHA-256 pins for every download live in
  `scripts/ci/checksums.sha256` (T-05b). **Bumping Godot or GUT** means adding
  the new pins there too, or the install fails by design. The Godot cache
  keys hash that file, so a pin change re-downloads and re-verifies.
- **Vendor (T-03).** Pins: `vendor/sources.json`; licenses:
  `vendor/LICENSES.md`; re-fetch or verify with `scripts/vendor/sync.sh`.
  Big Summer templates are on-demand: `scripts/vendor/sync.sh fetch
  summer-template-<slug>` before using one. Results on stock Godot are in
  `vendor/summer/TEMPLATES.md` (none needs Summer's engine fork).
- **Skills (T-03).** `.claude/skills/` is generated by
  `scripts/vendor/build_skills.py`; never hand-edit it. Summer skills name
  `summer_*` MCP tools we don't have: use the Genex tools listed in
  `vendor/genex/README.md` (T-05 wraps them).
- **Template import test (T-03).** `tests/vendor/test_template_import.py`
  imports, loads and runs the three committed templates headless with T-02's
  pinned Godot (`scripts/ci/install-godot.sh`, shared cache), or `$GODOT_BIN`.
  TEMPLATES.md also records 4.8-stable results, in case the pin moves.
  The `test` job shares the Godot jobs' cache and has a 20-minute timeout
  (T-05b).
- **Debug protocol (T-03).** `docs/decisions/0003-debug-protocol.md`; the
  debugger agent appends verified fixes to `docs/debug-log.md`.

- **Harness (T-05).** `server/harness/`, see its README and
  `docs/decisions/0004-harness.md`. `make test` runs its typecheck, mocked
  tests and a real-Godot health check (Godot is downloaded in the `test` job,
  like T-03's template test). Roles take fakes from `src/fake.ts`; T-06 and
  T-07 call `runHarness()` from `src/harness.ts`.
- **Harness live test.** `.github/workflows/harness-live.yml` (T-05b) runs
  `make harness-live` with the `ANTHROPIC_API_KEY` repo secret. Manual only
  (Actions, harness-live, Run workflow): a run can cost up to about $20
  (budgets in `server/harness/tests/live/live.test.ts`) and the key draws on
  prepaid credits with no monthly cap, so do not add push or PR triggers.
  Without the secret it skips with a notice. Not a required check.
- **Guard and lettered tasks (T-05b).** The guard now reads only the task
  file for the exact id (`T-05b` reads `T-05b-*.md`, not `T-05-*.md`), and no
  longer drops the leading dot of `.github/` in "Allowed protected paths".
- **Gates (T-07).** `server/gates/`, see its README and
  `docs/decisions/0007-gates.md`. Use `server/gates/bin/gates.mjs run` (the
  harness with gates) or pass `deps.gates = new GatePipeline(...)` to
  `runHarness()`; T-08 should do that. `make test` runs `gates-test`: mocked
  tests plus six real-Godot fixtures (installs Xvfb on CI when missing).
  `make harness-live` now also runs `gates-live` (real reviewer: neon pink
  against a muted style bible is rejected). Godot runs that need a display
  must use `scripts/ci/with-display.sh`, not `xvfb-run`: `xvfb-run` hangs
  inside the sandbox's pid namespace (this also affected `GodotChecks`' full
  mode, now fixed). Games: put the player in group `player` (or name it
  `Player`) and name movement actions `move_*` so the playtester can check
  that the player moves. Style bibles go in `.buildparty/style-bible.md`
  with `#rrggbb` palette codes (M2 creates them; the gates already read them).
- **Gates follow-ups (proposals, not done in T-07).** Flag weakened or
  deleted tests in the worker diff at the build gate (listed for T-07 above,
  but the task file does not include it); a model-driven exploratory
  playtest behind the `Playtester` interface; proof from outside the game
  process (the gates grab the Xvfb screen and player state themselves, since
  game code shares the playtester's process; see 0007 item 5); multiplayer playtests and
  human playtest notes (M2); turn debug-log Rules into executable proactive
  checks once three entries share an error code.
- **Harness follow-ups.** Multi-frame screenshots for motion criteria (Genex
  `play with keys`); kernel-enforced network allowlist; give workers a
  sandboxed `check` tool so they can self-verify; flag weakened tests in the
  worker diff (proposed gates follow-up above); build the sandbox root from an allowlist of read-only
  binds so host Unix sockets are blocked by the kernel, not by a scan (gaps
  listed in 0004); run `tests/sandbox.test.ts` in the live workflow too, since
  GitHub's runners skip the namespace tests in the `test` job.
- **Closed for confined harness runs in T-26e** (decision 0026e: the jail's
  root is an allowlist of binds and worker runs have an empty network
  namespace, so neither path nor abstract sockets reach the host). Was:
  **Tracked security gap: host sockets in the worker sandbox (from T-05,
  open).** Host Unix sockets (Docker, D-Bus, systemd) are cut off by a
  start-up scan, not by the kernel. Gaps: a socket in a folder the harness
  user cannot list (only when the harness runs as non-root), a socket created
  after the scan outside `/run`, sockets under `/usr`, `/boot`, `/snap`, and
  abstract sockets in `allowlist` network mode (details in 0004). Owner:
  T-07 did not take it (outside its task file); a dedicated security task before
  any untrusted user code runs on shared hosts (M2). Fix: build the sandbox
  root from an allowlist of read-only binds (see 0004). Not fixed in T-05b.

- **Question flow (T-06).** `server/flow/`, see its README and
  `docs/decisions/0006-question-flow.md`. `make test` runs `flow-test`
  (mocked models). For T-08: call the JSON API (`flow serve`, routes in the
  README) or import `FlowSession`; when a flow finishes, run
  `plan.kit.setup` to copy the kit into the game folder, then each
  `plan.tasks[i]` as `runHarness({task, acceptance})` in order. The kit
  templates are not yet set to `window/stretch/mode="canvas_items"` or the GL
  Compatibility renderer; task P-01 asks the worker to set the stretch mode,
  but T-08 should check the renderer and export preset after the copy.
  Nine of the twelve kits (including the default platformer) are on-demand:
  `kit.setup` runs `scripts/vendor/sync.sh fetch`, which the guard hook only
  allows for a task whose file lists `vendor/` under allowed protected paths
  (or fetch them all once, in a task that does).
- **Flow live test.** `make flow-live` (real Sonnet and Opus) skips without
  `ANTHROPIC_API_KEY`; run it with harness-live, suite `flow` (T-08).
- **Flow follow-ups.** The IP guard is a hand-kept name list (decision 0006);
  extend it when playtests find misses. Style frames (images) for the art
  step come in M2.

- **Shared packages (T-09).** `packages/protocol` and `packages/board`,
  built by `make packages-test` (root `npm ci`, build, typecheck, tests).
  The root `package.json` is an npm workspace for `packages/*` only;
  `server/*` packages keep their own lockfiles. To use the shared code from
  `server/app` (T-10) or the web client (T-11), import `@buildparty/protocol`
  or `@buildparty/board` by name: Node finds them in the root `node_modules`
  after `make packages-test` (checked by `tests/test_packages.py`), or add the
  new package to the root workspace list. The browser client still needs a
  bundler (T-11). After changing a schema, run
  `npm run docs -w @buildparty/protocol` and bump `PROTOCOL_VERSION` on
  breaking changes; a test fails when `docs/protocol.md` is stale.
- **Board rules (T-09), with guesses marked.** Actions are pure and return
  `{ok, state, events}` or `{ok: false, error: {code}}`; the server maps
  events to state patches and errors to `notice` messages. Ties: everyone and
  inspire modes run a runoff (tied cards' votes cleared, then
  `tally({cardIds, round: 2})`); a tie in round 2 goes to the host's +1, else
  the first-posted card [guess, so a vote always ends]. Leader mode: the
  leader's +1 wins, otherwise `leader-decides`. A leaving friend's lanes go to
  `director` and their votes are withdrawn; the host cannot leave [guess]; a
  leaving leader hands leadership back to the host [guess]. Work starts only
  after `approvePlan` (host, or leader in leader mode); a new proposal resets
  approval; `done` needs build, playtest and reviewer all `pass`, and
  done/failed release that task's path claims (and
  cannot claim new ones); moving back to todo or doing clears old gate
  results. A claimed path without a trailing `/` also covers anything under it. `applyClientMessage` routes
  vote, claim-lane, approve-plan, set-mode and start-phase; join,
  chat-to-buddy and playtest belong to the server (T-10, T-12).

- **Buddy agent (T-12).** `server/agents/buddy/`, see its README and
  `docs/decisions/0012-buddy-agent.md`; personality and rules in
  `agents/buddy/AGENT.md` (also the model's system prompt). `make test` runs
  `buddy-test` (mocked models, real Board logic). For T-15: make one
  `BuddyHub` per room (`attach(link)` takes T-10's `PartyLink`), and call
  `hub.onBoardEvents(events)` after every accepted action and
  `hub.onNotice(memberId | null, notice)` for gate failures (codes
  `gate-build-fail`, `gate-playtest-fail`, `gate-reviewer-fail` get plain
  words). Dispatch events after `act` returns, not inside it. Give the hub a
  SQLite `MemoryStore` so buddies survive restarts. `BuddyGateway` and
  `PartyLink` in `src/types.ts` are copies of `server/app/src/buddy.ts`
  (checked identical after T-10 merged; `act` takes `addCard` and `vote`):
  `BuddyHub` can be returned from T-10's `BuddyGatewayFactory` as is.
- **Buddy follow-ups (not done in T-12).** Add `suite: buddy` to
  `.github/workflows/harness-live.yml` running `make buddy-live` (under $1;
  T-12 had no `.github` access), and run it once. The T-06 flow still parks
  "co-op", "with friends" and "multiplayer" pitches as Later, which is wrong
  inside a party: T-13 or T-15 should relax that guard for party sessions.
  Card refs use plain strings (`card:<id>`, `to:<memberId>`); a typed field in
  the protocol would be cleaner (a protocol change, so its own small PR).
  The per-member cap ($0.50) is a guess; tie it to the host's party budget.
- **Netcode (T-18).** `games/_shared/net/README.md` is the API for kit
  authors; decision 0018. To make a kit multiplayer (T-19): run
  `python3 scripts/game/sync_net.py games/<name>`, add the autoload
  `Net="*res://addons/bp_net/net.gd"`, call `Net.spawn_players` and
  `Net.sync` in `_ready` on every side, send input with
  `Net.send_to_server` and check `Net.sender_owns` in every `any_peer` RPC.
  Never edit `addons/bp_net/` (a test fails on drift). `make mp-test` runs
  `scripts/ci/mp_check.py` and `tests/mp/web_check.mjs` against
  `games/mp-smoke` (about 1 minute; outputs and screenshots in
  `build/ci/mp-smoke/`, printed as base64 on CI). For T-22: the server is
  `godot --headless --path <game> -- --server --port=N --token=T
  --max-players=6`; it prints `Net: server on port N` when listening and
  sets `Engine.max_fps = 60`. Clients get the token in the URL
  (`?server=ws://host:N&token=T` for mp-smoke's web page); it goes in the
  auth message, not the handshake; auth fails closed, approved-but-unjoined
  peers count toward the cap, and `server_relay` is off (clients only talk to
  the server). Godots started together must not share
  `user://` (shader cache race logs `shader_gles3` errors): mp_check gives
  each process its own `XDG_DATA_HOME`.
- **Kits (T-19).** `games/_kits/README.md` is the kit contract; decision
  0019. A party game starts from `cp -r games/_kits/<kit>/. games/<game>/`
  (the plan's `kit.setup`). For T-20: snapshot with
  `WorldState.get_state()` before a reload and `set_state()` after;
  gameplay is in `kit/` scenes and scripts, the only autoloads are `Net`
  plus the template's `GameManager` and `Sfx` (platformer) which a patch must
  not touch. For T-21: point at nodes by their `bp_id` meta (`coin_5_7`,
  `enemy_12`, `beacon_0`, `player_<peer id>`). The state is a
  plain Dictionary with `kit` and `version` (2 since T-24b); players are
  keyed by member id (T-24b, `player_roster.gd`) and restored when they
  rejoin; set_state returns false (changing nothing) on a client or for
  malformed data, and Persist then tries the next older save. For T-22: kits take the same server
  flags as mp-smoke (`--server --port --token`), clients `--url`, `--name`,
  `--member`, or `?server=&token=&name=&member=` on the web.
- **Kit saves (T-24b).** Decision 0024b, each KIT.md "Saves". For T-20 (hot
  reload): `get_state()`/`set_state()` now carry `players` by member id and
  `legacy_players`; a reload keeps saves of friends who are offline. For
  T-26/whoever builds kits into the image: the kits already have
  `addons/bp_persist`, so `server/worlds` sessions work on them as on
  mp-smoke. Follow-ups: (1) **done in T-24d**: the member id comes from
  the verified world ticket (`Net.member_of`), never the client. (2) Two tabs
  of one friend: since T-24d the newest tab plays and the older connection is
  dropped by Net (one connection per member); the `<id>~2` path is only a
  fallback for the frame before the old node is freed. Device ids are gone. (3) Arena's spawn timer and open-world drones' patrol phase
  restart from zero after a load (under a few seconds; not saved on
  purpose).
- **Kit follow-ups (not done in T-19).** Platformer: boss tile skipped (not
  networked), one level, crumble-block shake client-side. Arena: no level-up
  upgrades, extra weapons or boss. Open world: no car, no interactive props,
  smaller world (3 chunks). Party genre mapping is a guess: racing, shooter,
  sandbox, adventure, puzzle and tower defense keep solo templates and park
  online play. Kits are not on the preview site yet. The RPG kit from T-08 is
  still broken (not touched here). GUT downloads are blocked in worker
  sandboxes (clone `bitwes/Gut` tag v9.6.1 into `addons/gut` to run GUT
  locally; CI downloads it).
- **Netcode follow-ups (not done in T-18).** No client interpolation or
  prediction (fine on nearby servers; add before far-away hosting); `wss://`
  needs TLS in front of the game server (T-22); no automatic reconnect
  (T-20's restart fallback needs it); tokens are one shared party token, not
  per member (T-22 could mint per-member tokens from the party server). The
  6-player cap matches the party cap. The preview site picks up `mp-smoke`
  and runs it offline (solo); playing together on a hosted link needs a
  hosted game server (T-22).
- **Director (T-13).** `server/agents/director/`, see its README and
  `docs/decisions/0013-director.md`; role and rules in
  `agents/director/AGENT.md` (also the Opus system prompt, with the borrowed
  brainstorming and brainstorm-game skills). `make test` runs
  `director-test` (mocked scenarios for every mode, real Board logic, fake
  timers). For T-15: one `Director` per room with `gamesRoot` = the repo's
  `games/`; `attach(link)` takes T-10's `PartyLink`; call
  `director.onBoardEvents(events)` after every accepted action, the
  Director's own included (dispatch after `act` returns, as for buddies);
  wire a host "skip the wait" control to `director.skip(memberId)` (no
  protocol message yet); `onDone(result)` hands `result.slug` and
  `result.gameDir` to T-14's Producer (its `RealizeSession` takes the
  winning card as `ideate.pitch`: the card with id `result.winnerId`). The Director moves the party to
  realize with the host as actor. For T-14: the Director also writes T-06's
  `style-bible.md` and `plan.json` next to GameSoul.md (T-06's writer makes
  all three); replace the plan freely.
- **Director follow-ups (not done in T-13).** Add `suite: director` to
  `.github/workflows/harness-live.yml` running `make director-live` (under
  $2; T-13 had no `.github` access) and run it once: the live suite has not
  run yet. No Board action sets `party.gameSlug` (a small Board PR). A
  protocol message for the host's skip (T-15). T-06's `trimCreep` can glue
  words when it keeps a clause after a dropped one ("100 trackswith
  friends", because "tracks" is not in its creep list): a flow fix. Waits
  (5, 3, 5 minutes) and the $1 cap are guesses; tie the cap to the host's
  party budget. The GameSoul schema is one player; party pitches asking for
  online play are parked as "Play it together online (the live world, M3)".

- **Web client (T-11).** `app/web/README.md` and decision 0011. Server
  switch: `VITE_PARTY_SERVER` (build time; empty = same origin, which is what
  the T-17 image serves). Wire convention with T-10 lives in
  `app/web/party/src/net/connection.ts` (`welcome` message, exactly one of
  memberToken, hostToken, inviteToken; seat in localStorage). `make
  web-test` runs typecheck, Vitest, `vite build` and Playwright (installs
  Chromium on CI). `app/web/index.html` is still the T-08 studio page; the
  preview site copies only that file from `app/web` (`build_site.py`
  `APP_IGNORE`). Follow-ups: (1) T-15: point `playwright.config.ts` (or a
  copy of `tests/e2e/party.spec.ts`) at the real server; the mock's test
  routes `/mock/parties/:id/cards|seed` have no T-10 twin, so a real-server
  e2e posts cards through the buddy instead. (2) Add `welcome` to
  `packages/protocol` (T-10 follow-up), then validate it with zod in
  `connection.ts`. (3) The preview site does not host the client yet (it
  needs a party server); T-17/T-15 serve `app/web/dist`. (4) Bundle is about
  560 kB minified (zod plus Colyseus); split later if phones load slowly.
  (5) The mic button is a disabled placeholder (voice is M3+).

- **Party server (T-10).** `server/app/`, see its README and
  `docs/decisions/0010-party-server.md`. `make app` runs it on :2567;
  `make app-test` is in `make test`. Wire: join with `{v:1,type:"join",name}`
  plus one of `inviteToken`, `hostToken`, `memberToken`; the server sends
  `welcome` (memberId, memberToken), then a full `state`, then JSON patches
  with `seq`. Agents (buddies T-12, Director T-13) change the Board through
  `PartyLink.act(action, input)` from `BuddyGateway.attach`; T-15 passes the
  real gateway as `createPartyServer(config, {buddies})`. Guesses: the brief
  said 8 people, the protocol caps members at 6, so 6 people with 2 tabs
  each; `buddy-say` goes only to that member; a `playtest` message is
  logged as a `note` event (T-16 reads it).
- **Party server follow-ups (not done in T-10).** Add `welcome` and the
  `hostToken`/`memberToken` join fields to `packages/protocol` (small protocol
  PR); unload idle party rooms (all saved parties load at boot today);
  drizzle-kit migrations once a column changes; a way for the host to remove
  a member (Board `leave` exists, no client message yet); invite join limits
  are one bucket per party today, because Colyseus reads the client address
  from proxy headers it does not verify (a trusted-proxy setting would allow a
  per-address limit). Behind a proxy, `POST /parties`'s per-address limit sees
  the proxy's address until Express `trust proxy` is set to the real hop count.
- **App image (T-17).** `docs/deploy.md`. `docker compose up --build`
  serves everything on port 2567; `deploy/smoke.sh [url]` checks it. The
  image runs `npm start` in `server/app` with `PORT`, `HOST`,
  `DATABASE_PATH` (`/data/...`), `WEB_DIR` and `PUBLIC_URL` (contract agreed
  with T-10 and T-11); until `server/app` exists, `deploy/fallback-server.mjs`
  serves `/health` and the web build, and the smoke skips the party check
  with a notice. Once `server/app/package.json` is in the repo, the CI
  `image` job requires `POST /parties` to work and the party's
  `/invite/<token>` to survive a container restart. The image mounts no host
  sockets and app processes never run as root (CI checks it), which closes
  the T-05 host-socket note for this image (not for other hosts). Building
  behind a proxy that blocks the Debian mirrors: `--build-arg
  RUNTIME_IMAGE=node:22-bookworm`. Deploy: `deploy-app.yml` on main, skipped
  with a notice until **Mike adds `FLY_API_TOKEN` (optional, M2 works
  without it)**, as an environment secret of `production` limited to `main`;
  steps in `docs/deploy.md`. Fly region `gru` is a guess. The flyctl
  installer action is unpinned (`@master`, as Fly documents); a compromised
  action could swap the flyctl that receives the token, which is why the
  token is an app-scoped deploy token in a main-only environment.

## Repo settings

**Set by Mike (2026-12-17).** The Claude GitHub proxy refuses repository
settings writes, so Mike set these by hand:

1. Settings, General, Pull Requests: **Allow auto-merge** and
   **Automatically delete head branches** are on.
2. Ruleset "Protect main" (no bypass): pull request required with 0
   approvals (reviewer sessions run as the same GitHub account, and GitHub
   does not let an author approve their own PR), status check `ci` required,
   force pushes blocked, deletions restricted.
3. Repo secrets exist: `ANTHROPIC_API_KEY` (prepaid credits, no monthly cap:
   keep live runs rare), `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`.

A worker still never merges by hand: it enables auto-merge (squash) on a PR
once the reviewer session approves, and GitHub merges when `ci` is green.
