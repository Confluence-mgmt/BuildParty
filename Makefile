.PHONY: check
check: docs-check lint test roblox-test desktop-test

# T-49b docs indexes (docs/features/docs-process.md): docs-check fails on an
# unsorted or incomplete docs/tasks or docs/decisions index, or a
# docs/PROGRESS.md that is not generated from docs/progress/; it is also the
# fast `docs` CI job and runs inside make test (tests/test_docs.py).
# docs-fix sorts the indexes, adds missing lines and regenerates PROGRESS.md:
# run it before pushing and after every merge of main.
.PHONY: docs-check
docs-check:
	node scripts/docs/docs.mjs check

.PHONY: docs-fix
docs-fix:
	node scripts/docs/docs.mjs fix

.PHONY: lint
lint: strings-check
	npx --yes markdownlint-cli2@0.17.2
	python3 -m yamllint -s .

# T-48: players and hosts never see money words (budget, cost, spend, $):
# scans the web app's copy and the agents' chat lines and prompt templates,
# skips admin pages; legitimate uses go in tools/strings/allowlist.txt.
# Its own tests (seeded violations) run in make test (tests/test_user_strings.py).
.PHONY: strings-check
strings-check:
	python3 tools/strings/check.py

# T-15h: every suite registers itself with `TEST_SUITES += <suite>` on
# the line above its own `.PHONY:` line, so adding a suite touches no
# shared line (docs/features/ci.md). Second expansion lets `test:` see
# suites defined below it; `make test-suites` prints them (the ci shards
# read it). app-test-deps first: suites run in file order, so none may
# rely on an earlier suite having installed its node_modules.
.SECONDEXPANSION:
.PHONY: test
test: app-test-deps $$(TEST_SUITES)
	python3 -m unittest discover -s tests -t . -v

.PHONY: test-suites
test-suites:
	@echo $(TEST_SUITES)

# T-18 multiplayer: a headless mp-smoke server and 2 scripted clients agree on
# positions and the counter 1 s after the last change (a wrong token is
# refused; a screenshot per client), then the Web export in 2 browsers
# (desktop and phone) both see 2 players. Outputs in build/ci/mp-smoke/.
# On CI the screenshots are also printed as base64 (scripts/ci/mp-shots.sh).
TEST_SUITES += mp-test
.PHONY: mp-test
mp-test:
	@if [ "$$CI" = "true" ] && ! command -v Xvfb >/dev/null; then \
	  scripts/ci/apt-install.sh -f scripts/ci/display-packages.txt; fi
	scripts/ci/import.sh games/mp-smoke
	python3 scripts/ci/mp_check.py games/mp-smoke
	scripts/ci/export-web.sh games/mp-smoke
	cd tests/mp && npm ci --no-audit --no-fund --loglevel=error
	@if [ "$$CI" = "true" ]; then scripts/ci/apt-install.sh --update-only && cd tests/mp && npx playwright install --with-deps chromium >/dev/null; fi
	GODOT=$$(scripts/ci/install-godot.sh) node tests/mp/web_check.mjs build/ci/mp-smoke/web games/mp-smoke build/ci/mp-smoke/web-check
	@if [ "$$CI" = "true" ]; then scripts/ci/mp-shots.sh build/ci/mp-smoke; fi

# T-26c launcher for party code (server/sandbox): typecheck, unit tests, then
# real Godot: from inside an import, an export and a game server, a probe
# script reaches none of the app's secrets; a fork bomb and a memory hog die.
TEST_SUITES += sandbox-test
.PHONY: sandbox-test
sandbox-test:
	cd server/sandbox && npm ci --no-audit --no-fund --loglevel=error
	cd server/sandbox && npm run typecheck && npm test
	cd server/sandbox && GODOT=$$(../../scripts/ci/install-godot.sh --templates) npm run test:godot

# T-22 game server manager (server/gamehost): typecheck, tests with a fake game
# server (start, connect, idle stop, crash and restart, caps, two parties
# isolated, the /play proxy, Edgegap against a mocked API), then the real thing:
# two headless Godot mp-smoke worlds, a Godot player each through the proxy.
TEST_SUITES += gamehost-test
.PHONY: gamehost-test
gamehost-test:
	cd server/gamehost && npm ci --no-audit --no-fund --loglevel=error
	cd server/gamehost && npm run typecheck && npm test
	cd server/gamehost && GODOT=$$(../../scripts/ci/install-godot.sh) npm run test:godot

# T-28 game store (server/gamestore): typecheck, unit tests (create, edit,
# commit, tag, read, checkout, soft delete; adopt party folders and T-16
# playtest repos; local and R2 object stores, SigV4 against AWS's example;
# export zip contents and README; the harness on a store workspace; the
# migration of studio games on a fixture monorepo), then the acceptance check:
# exported smoke and platformer games import headless in Godot 4.6.3 with 0 errors.
# T-42 third-party licences (tools/licenses): unit tests, then the check that
# fails when a production npm package, vendored source or tool has a licence
# that is not allowed (or none). Allowed list and reviewed exceptions:
# tools/licenses/policy.json. The /legal/licenses page is built from the same
# report by app/web's Vite plugin. No installs, no network.
TEST_SUITES += licenses-test
.PHONY: licenses-test
licenses-test:
	node --test tools/licenses/test/*.test.mjs
	node tools/licenses/licenses.mjs check

# T-34 engine adapters (server/engines): typecheck, the registry and lint tests
# (callers reach Godot only through the adapter; the adapter starts no process),
# the conformance suite's contract on every registered adapter, then the
# conformance runtime checks on real Godot 4.6.3 (check, GUT tests, full build
# with screenshot, headless play, Web export, .pck patch, changed-script check).
TEST_SUITES += engines-test
.PHONY: engines-test
engines-test:
	for d in server/harness server/gates server/flow server/gamehost server/livereload server/mergequeue; do \
	  test -d $$d/node_modules || (cd $$d && npm ci --no-audit --no-fund --loglevel=error) || exit 1; done
	@if [ "$$CI" = "true" ] && ! command -v Xvfb >/dev/null; then \
	  scripts/ci/apt-install.sh -f scripts/ci/display-packages.txt; fi
	cd server/engines && npm ci --no-audit --no-fund --loglevel=error
	cd server/engines && npm run typecheck && npm test
	cd server/engines && GODOT=$$(../../scripts/ci/install-godot.sh --templates) npm run test:godot

# T-35 Roblox toolchain (tools/roblox, games/_roblox, server/engines/roblox):
# install the pinned tools (SHA-256 checked, cached), run tools/roblox/check.sh
# (Selene, StyLua, luau-lsp, Lune specs, rojo build -> build/ci/<name>/<name>.rbxl)
# on every place under games/_roblox/, then the Roblox adapter's conformance
# runtime checks and its own tests on the real tools, then (T-37) the
# non-visual gates on the real tools (mocked models: tests/roblox in
# server/gates), then T-38's party scenario (a group picks Roblox, the obby
# kit, 2 lane tasks pass the real Roblox build gate, the .rbxl downloads).
# The CI `roblox` job.
.PHONY: roblox-test
roblox-test: app-test-deps
	for d in server/harness server/gates server/flow server/gamehost server/livereload server/mergequeue server/engines; do \
	  test -d $$d/node_modules || (cd $$d && npm ci --no-audit --no-fund --loglevel=error) || exit 1; done
	export BP_ROBLOX_BIN=$$(tools/roblox/install.sh) && \
	  for g in games/_roblox/*/; do test -f $$g/default.project.json || continue; tools/roblox/check.sh $$g || exit 1; done && \
	  (cd server/engines && npm run test:roblox) && \
	  (cd server/gates && npm run test:roblox) && \
	  (cd server/app && npm run test:roblox)

# T-45 Steam (tools/steam): SteamPipe layout (dry and real ids), VDF escaping,
# upload.sh skipping without the Steam variables and running a fake steamcmd.
TEST_SUITES += steam-test
.PHONY: steam-test
steam-test:
	node --test tools/steam/test/*.test.mjs

# T-45 desktop exports (server/engines/godot/export-desktop): the real exports on
# the pinned Godot with the desktop templates, then scripts/ci/export-desktop.sh
# on the platformer kit (Windows, Linux, macOS unsigned; Linux run headless 5 s;
# a frame from the exported build; dry SteamPipe layout; upload skips).
# The CI `desktop-export` job.
.PHONY: desktop-test
desktop-test:
	for d in server/harness server/gates server/flow server/gamehost server/livereload server/mergequeue server/engines; do \
	  test -d $$d/node_modules || (cd $$d && npm ci --no-audit --no-fund --loglevel=error) || exit 1; done
	@if [ "$$CI" = "true" ] && ! command -v Xvfb >/dev/null; then \
	  scripts/ci/apt-install.sh -f scripts/ci/display-packages.txt; fi
	cd server/engines && GODOT=$$(../../scripts/ci/install-godot.sh --desktop-templates) npm run test:desktop
	scripts/ci/export-desktop.sh games/_kits/platformer

# T-30 remix (server/remix): typecheck, the 3-generation credit chain, unpublished
# and deleted originals, the license block. The routes are in make app-test, the
# Director's remix opening in make director-test, the browser flow in make party-e2e.
TEST_SUITES += remix-test
.PHONY: remix-test
remix-test:
	test -d server/gamestore/node_modules || (cd server/gamestore && npm ci --no-audit --no-fund --loglevel=error)
	cd server/remix && npm ci --no-audit --no-fund --loglevel=error
	cd server/remix && npm run typecheck && npm test

# T-40 backups (server/backup): typecheck, unit tests (manifest hashes,
# unchanged games not bundled twice, retention and pruning, refusal to restore
# over live data, tampered files refused, the schedule, the CLI), then the
# restore drill: the real party server (npm start) with its backup schedule,
# parties, games and world saves, an interval and a shutdown backup, wipe,
# `backup restore --at latest`, the server again on the restored data, and the
# restored games import in Godot 4.6.3 with 0 errors. Log in build/backup-drill/.
TEST_SUITES += backup-test
.PHONY: backup-test
backup-test: app-test-deps
	cd server/backup && npm ci --no-audit --no-fund --loglevel=error
	cd server/backup && npm run typecheck && npm test
	cd server/backup && GODOT=$$(../../scripts/ci/install-godot.sh) npm run test:drill
	@if [ "$$CI" = "true" ]; then cat build/backup-drill/drill.log; fi

TEST_SUITES += gamestore-test
.PHONY: gamestore-test
gamestore-test:
	test -d server/harness/node_modules || (cd server/harness && npm ci --no-audit --no-fund --loglevel=error)
	cd server/gamestore && npm ci --no-audit --no-fund --loglevel=error
	cd server/gamestore && npm run typecheck && npm test
	cd server/gamestore && GODOT=$$(../../scripts/ci/install-godot.sh) npm run test:godot

# T-29 gallery (server/gallery): typecheck, unit tests (the published-games
# store: publish, republish, unpublish, list filters, search, sorts, plays
# once per viewer per day; the recipe redaction test; meta tag escaping).
# The visibility matrix and the HTTP redaction test run on the real party
# server in app-test (server/app/tests/gallery.test.ts); the browser test
# (publish, find it logged out, play, recipe) runs in party-e2e.
TEST_SUITES += gallery-test
.PHONY: gallery-test
gallery-test:
	test -d server/gamestore/node_modules || (cd server/gamestore && npm ci --no-audit --no-fund --loglevel=error)
	cd server/gallery && npm ci --no-audit --no-fund --loglevel=error
	cd server/gallery && npm run typecheck && npm test

# T-20 hot reload (server/livereload + games/_shared/reload): typecheck, unit
# tests (diff, live-or-restart rules, patch preset, control files), then the
# real thing on the platformer kit: a world under the real game host, 2
# headless friends and a late one (rendered under Xvfb for screenshots): live
# patch, a failed download that reconnects, restart path, broken-patch
# rollback. Times in build/livereload/timings.json, screenshots in
# build/livereload/shots/ (printed as base64 on CI).
TEST_SUITES += livereload-test
.PHONY: livereload-test
livereload-test:
	@if [ "$$CI" = "true" ] && ! command -v Xvfb >/dev/null; then \
	  scripts/ci/apt-install.sh -f scripts/ci/display-packages.txt; fi
	cd server/livereload && npm ci --no-audit --no-fund --loglevel=error
	test -d server/gamehost/node_modules || (cd server/gamehost && npm ci --no-audit --no-fund --loglevel=error)
	cd server/livereload && npm run typecheck && npm test
	cd server/livereload && GODOT=$$(../../scripts/ci/install-godot.sh) ../../scripts/ci/with-display.sh npm run test:godot
	@if [ "$$CI" = "true" ]; then for f in build/livereload/shots/*.png; do \
	  if [ -f "$$f" ]; then echo "::group::$$f base64"; base64 -w0 "$$f"; echo; echo "::endgroup::"; fi; done; \
	  cat build/livereload/timings.json; fi

# T-20b hot reload wired into the party server, with real Godot: the
# platformer kit as a party's own game under the real game host and /play
# proxy, 2 headless friends downloading patches through the members-only
# /patches route, the real agents (fake models) and call-out router: a live
# change, "Fixed" only after world.reloaded, a broken fix rolled back and the
# folder put back, a late joiner, the restart path, a change while the world
# is off. Events and logs in build/live-world/.
TEST_SUITES += live-world-test
.PHONY: live-world-test
live-world-test: app-test-deps
	@if [ "$$CI" = "true" ] && ! command -v Xvfb >/dev/null; then \
	  scripts/ci/apt-install.sh -f scripts/ci/display-packages.txt; fi
	cd server/app && GODOT=$$(../../scripts/ci/install-godot.sh --templates) ../../scripts/ci/with-display.sh node --import tsx --test --test-concurrency=1 tests/godot/*.test.ts
	@if [ "$$CI" = "true" ]; then for f in build/live-world/shots/*.png; do \
	  if [ -f "$$f" ]; then echo "::group::$$f base64"; base64 -w0 "$$f"; echo; echo "::endgroup::"; fi; done; fi

# T-23 live merge queue (server/mergequeue): typecheck, unit tests (rebase,
# gate cache, stacked batches, call-outs first and fairness, Director
# conflicts, rework, a live step that fails or throws), the 4-lane / 12-change
# simulation through the real harness, then the same on real Godot: the
# platformer kit live under the real game host with 2 headless friends, every
# merge hot-reloaded (T-20) and converged. Throughput in
# build/mergequeue/throughput.json, a late friend's screenshot in
# build/mergequeue/shots/ (printed as base64 on CI).
TEST_SUITES += mergequeue-test
.PHONY: mergequeue-test
mergequeue-test:
	@if [ "$$CI" = "true" ] && ! command -v Xvfb >/dev/null; then \
	  scripts/ci/apt-install.sh -f scripts/ci/display-packages.txt; fi
	for d in server/harness server/gates server/gamehost server/livereload; do \
	  test -d $$d/node_modules || (cd $$d && npm ci --no-audit --no-fund --loglevel=error) || exit 1; done
	cd server/mergequeue && npm ci --no-audit --no-fund --loglevel=error
	cd server/mergequeue && npm run typecheck && npm test
	cd server/mergequeue && GODOT=$$(../../scripts/ci/install-godot.sh) ../../scripts/ci/with-display.sh npm run test:godot
	@if [ "$$CI" = "true" ]; then for f in build/mergequeue/shots/*.png; do \
	  if [ -f "$$f" ]; then echo "::group::$$f base64"; base64 -w0 "$$f"; echo; echo "::endgroup::"; fi; done; \
	  cat build/mergequeue/throughput.json; fi

# T-21 call-outs (server/agents/callout): typecheck, router tests with mocked
# models (an owned lane, an unowned lane, an unknown object, confirm and
# drop, Fixed), then the acceptance check on real Godot: a scripted call-out
# on a platformer coin and an open-world beacon (scripts/ci/callout_check.py,
# rendered under Xvfb) becomes a task in the right lane with its screenshot.
TEST_SUITES += callout-test
.PHONY: callout-test
callout-test:
	@if [ "$$CI" = "true" ] && ! command -v Xvfb >/dev/null; then \
	  scripts/ci/apt-install.sh -f scripts/ci/display-packages.txt; fi
	test -f packages/board/dist/index.js || (npm ci --no-audit --no-fund --loglevel=error && npm run build)
	for d in server/flow server/agents/buddy server/agents/producer; do \
	  test -d $$d/node_modules || (cd $$d && npm ci --no-audit --no-fund --loglevel=error) || exit 1; done
	cd server/agents/callout && npm ci --no-audit --no-fund --loglevel=error
	cd server/agents/callout && npm run typecheck && npm test
	cd server/agents/callout && GODOT=$$(../../../scripts/ci/install-godot.sh) npm run test:godot

# T-19 multiplayer kits: every Godot check per kit (import, GUT, Web export,
# screenshot, and kit_check.py: a server, 2 clients and a late joiner converge).
# Needs Godot plus Xvfb; CI runs the same per kit in the games matrix jobs.
.PHONY: kits-test
kits-test:
	for kit in games/_kits/*/; do scripts/ci/check.sh "$${kit%/}" || exit 1; done

# T-24 persistent worlds: WorldStore unit and route tests, then the real
# mp-smoke game server (round trip, last-leave save, kill -9 restore within one
# autosave interval, migration, fallback to the last compatible save, host
# restore, also while the world runs). Installs the pinned Godot when CI=true
# or BP_GODOT_TESTS=1.
TEST_SUITES += worlds-test
.PHONY: worlds-test
worlds-test:
	cd server/worlds && npm ci --no-audit --no-fund --loglevel=error
	cd server/worlds && npm run typecheck && npm test && npm run test:godot

# T-09 shared packages (root npm workspace): protocol schemas and Board logic.
# Build, typecheck, tests (protocol doc freshness; Board coverage >= 90%).
TEST_SUITES += packages-test
.PHONY: packages-test
packages-test:
	npm ci --no-audit --no-fund --loglevel=error
	npm run build
	npm run typecheck --workspaces
	npm test

# T-11 web client (app/web): typecheck, Vitest component tests, production
# build, and Playwright (2 browsers against the mock party server). Needs the
# shared packages built first. On CI, installs Playwright's Chromium.
TEST_SUITES += web-test
.PHONY: web-test
web-test: packages-test
	cd app/web && npm ci --no-audit --no-fund --loglevel=error
	cd app/web && npm run typecheck && npm test && npm run build
	@if [ "$$CI" = "true" ]; then scripts/ci/apt-install.sh --update-only && cd app/web && npx playwright install --with-deps chromium >/dev/null; fi
	cd app/web && npx playwright test

# T-55 persona playtests, dry ($0): the persona driver on a scripted page with
# mocked models (visible-only actions, refusals, wait and content detectors,
# push-to-talk, concurrent host and friend), the report from a fixture
# transcript, config validation, the spend stop, and the dry calibration
# (3 seeded UX bugs, at least 2 found). Needs Playwright's Chromium. Runs as
# its own CI job `persona` (not in `make test`, which is long enough).
.PHONY: persona-test
persona-test:
	cd tools/persona-playtest && npm ci --no-audit --no-fund --loglevel=error
	cd tools/persona-playtest && npm run typecheck && npx tsx src/cli.ts validate
	@if [ "$$CI" = "true" ]; then scripts/ci/apt-install.sh --update-only && cd tools/persona-playtest && npx playwright install --with-deps chromium >/dev/null; fi
	cd tools/persona-playtest && npm test

# T-55 live persona playtest (paid, about $5 to $10 a run; manual only, also
# the persona-playtest workflow). Claude personas drive real browsers on the
# stack at TARGET (default the compose app on http://localhost:2567).
#   make persona-playtest SCENARIO=first-time-phone|host-and-friends|kid-everyone
#   make persona-playtest SCENARIO=calibrate     the 3 seeded bugs, one run each
#   make persona-playtest SCENARIO=<id> DRY=1    the free heuristic stand-in
# Refuses without ANTHROPIC_API_KEY, and when docs/spend-log.md is within one
# run's cap of the $180 stop. Reports land in docs/ux-findings/.
.PHONY: persona-playtest
persona-playtest:
	@test -n "$(SCENARIO)" || { echo "usage: make persona-playtest SCENARIO=<id>|calibrate [TARGET=http://localhost:2567] [DRY=1]"; exit 2; }
	test -d tools/persona-playtest/node_modules || (cd tools/persona-playtest && npm ci --no-audit --no-fund --loglevel=error)
	cd tools/persona-playtest && PERSONA_LIVE=$(if $(DRY),0,1) npx tsx src/cli.ts \
	  $(if $(filter calibrate,$(SCENARIO)),calibrate,run --scenario $(SCENARIO)) \
	  --target $(or $(TARGET),http://localhost:2567) $(if $(DRY),,--live)

# T-27 accounts (server/auth): passkeys with a software authenticator, cookie
# sessions, CSRF, guest claim (with a race), isAdmin from config only, Discord
# against a mocked OAuth server (skipped without its credentials).
# T-31 publish safety: policy categories, content levels, PublishChecks with a
# mocked classifier, reports and auto-hide, admin routes, audit log ($0).
TEST_SUITES += safety-test
.PHONY: safety-test
safety-test:
	test -d server/auth/node_modules || (cd server/auth && npm ci --no-audit --no-fund --loglevel=error)
	cd server/safety && npm ci --no-audit --no-fund --loglevel=error
	cd server/safety && npm run typecheck && npm test

# T-31 live: a small labeled set through Haiku 5.5 (well under $1); writes
# build/safety-live.json with precision and recall. Needs ANTHROPIC_API_KEY.
.PHONY: safety-live
safety-live:
	test -d server/safety/node_modules || (cd server/safety && npm ci --no-audit --no-fund --loglevel=error)
	cd server/safety && npm run test:live

# T-50 hosted voice (server/voice): typecheck, the adapter tests against a
# mocked Deepgram and ElevenLabs (selection by keys, limits, a voice per
# buddy). No keys, no network. The browser side is in make web-test.
TEST_SUITES += voice-test
.PHONY: voice-test
voice-test:
	cd server/voice && npm ci --no-audit --no-fund --loglevel=error
	cd server/voice && npm run typecheck && npm test

# T-39 observability (server/obs): typecheck, unit tests (redaction of
# secrets, tokens and emails; the Prometheus text format; JSON log lines with
# request and party ids; the ErrorReporter against a mock Sentry; disk use;
# admin-only /metrics and /api/admin/health on Express), then a scripted party
# run through the real party server (no models, $0) whose metrics are checked.
TEST_SUITES += obs-test
.PHONY: obs-test
obs-test: app-test-deps
	test -d server/app/node_modules || (cd server/app && npm ci --no-audit --no-fund --loglevel=error)
	cd server/obs && npm ci --no-audit --no-fund --loglevel=error
	cd server/obs && npm run typecheck && npm test

# T-32b budget meter (server/budget): cost store, 80%/100% thresholds, the
# job queue at 100%, cost estimates; then the routes and a mid-session join
# through the real party server (fake models, $0).
TEST_SUITES += budget-test
.PHONY: budget-test
budget-test: app-test-deps
	test -f packages/board/dist/index.js || (npm ci --no-audit --no-fund --loglevel=error && npm run build)
	test -d server/flow/node_modules || (cd server/flow && npm ci --no-audit --no-fund --loglevel=error)
	test -d server/safety/node_modules || (cd server/safety && npm ci --no-audit --no-fund --loglevel=error)
	cd server/budget && npm ci --no-audit --no-fund --loglevel=error
	cd server/budget && npm run typecheck && npm test

TEST_SUITES += auth-test
.PHONY: auth-test
auth-test:
	cd server/auth && npm ci --no-audit --no-fund --loglevel=error
	cd server/auth && npm run typecheck && npm test

# T-10 party server (server/app): typecheck, unit tests, 3-client integration
# test with a server restart, and a SIGKILL crash-restart test; T-15 adds the
# real buddy in a real room (imports server/agents/buddy and server/flow). Needs
# the shared packages built (packages-test, or the line below when run alone).
TEST_SUITES += app-test
.PHONY: app-test
app-test: app-test-deps
	cd server/app && npm run typecheck && npm test

.PHONY: app-test-deps
app-test-deps:
	test -f packages/board/dist/index.js || (npm ci --no-audit --no-fund --loglevel=error && npm run build)
	test -d server/flow/node_modules || (cd server/flow && npm ci --no-audit --no-fund --loglevel=error)
	test -d server/agents/buddy/node_modules || (cd server/agents/buddy && npm ci --no-audit --no-fund --loglevel=error)
	test -d server/agents/director/node_modules || (cd server/agents/director && npm ci --no-audit --no-fund --loglevel=error)
	test -d server/agents/producer/node_modules || (cd server/agents/producer && npm ci --no-audit --no-fund --loglevel=error)
	test -d server/agents/feedback/node_modules || (cd server/agents/feedback && npm ci --no-audit --no-fund --loglevel=error)
	test -d server/agents/callout/node_modules || (cd server/agents/callout && npm ci --no-audit --no-fund --loglevel=error)
	test -d server/harness/node_modules || (cd server/harness && npm ci --no-audit --no-fund --loglevel=error)
	test -d server/assets/node_modules || (cd server/assets && npm ci --no-audit --no-fund --loglevel=error)
	test -d server/gamehost/node_modules || (cd server/gamehost && npm ci --no-audit --no-fund --loglevel=error)
	test -d server/auth/node_modules || (cd server/auth && npm ci --no-audit --no-fund --loglevel=error)
	test -d server/worlds/node_modules || (cd server/worlds && npm ci --no-audit --no-fund --loglevel=error)
	for d in server/gates server/livereload server/mergequeue server/gamestore server/gallery server/safety; do \
	  test -d $$d/node_modules || (cd $$d && npm ci --no-audit --no-fund --loglevel=error) || exit 1; done
	test -d server/app/node_modules || (cd server/app && npm ci --no-audit --no-fund --loglevel=error)

# T-15 M2 acceptance: three browsers (host on desktop, two friends on phones)
# against the real party server with the real agents and fake models ($0):
# join, pitch, merge, vote, GameSoul, realize votes with style frames, lanes,
# plan approval, a dry harness build, a play link. Video and screenshots land
# in app/web/test-results/party-e2e/. CI job `party-e2e`.
.PHONY: party-e2e
party-e2e:
	test -f packages/board/dist/index.js || (npm ci --no-audit --no-fund --loglevel=error && npm run build)
	for d in server/flow server/harness server/assets server/auth server/worlds server/gamestore server/gallery server/safety server/remix server/agents/buddy server/agents/director server/agents/producer server/agents/feedback server/agents/callout server/app app/web; do \
	  test -d $$d/node_modules || (cd $$d && npm ci --no-audit --no-fund --loglevel=error) || exit 1; done
	@if [ "$$CI" = "true" ]; then scripts/ci/apt-install.sh --update-only && cd app/web && npx playwright install --with-deps chromium >/dev/null; fi
	cd app/web && npx playwright test -c playwright.party.config.ts --trace off

# T-26 (M3 done): three friends build live, end to end. The party server as
# `npm start` wires it (fake models, $0; a scripted lane agent), real Godot for
# the game server, the party's own web build and every live patch; three
# browsers (desktop host, a phone, a desktop): request, call-out, two lanes at
# once, playtest, server restart. Videos, screenshots and timings in
# app/web/test-results/world-e2e/. CI job `world-e2e`.
.PHONY: world-e2e
world-e2e: app-test-deps
	for d in server/assets server/auth server/worlds server/gamestore server/gamehost server/livereload server/mergequeue app/web; do \
	  test -d $$d/node_modules || (cd $$d && npm ci --no-audit --no-fund --loglevel=error) || exit 1; done
	@if [ "$$CI" = "true" ]; then scripts/ci/apt-install.sh --update-only && cd app/web && npx playwright install --with-deps chromium >/dev/null; fi
	cd app/web && VITE_PARTY_SERVER= npx vite build >/dev/null
	cd app/web && GODOT=$$(../../scripts/ci/install-godot.sh --templates) npx playwright test -c playwright.world.config.ts --trace off

# T-26 live variant (manual, Mike-funded, never in CI): the same three-friend
# world e2e, but the asked changes (Ben's request, Cy's call-outs, Ana's
# request) are made by the real harness with Claude workers, at most $1.50
# each with 2 attempts (4 changes, under $10 in all). The party chat stays
# scripted. Needs ANTHROPIC_API_KEY; harness-live suite `world`.
.PHONY: live-world-live
live-world-live:
	@test -n "$$ANTHROPIC_API_KEY" || (echo "live-world-live needs ANTHROPIC_API_KEY" >&2; exit 1)
	BP_WORLD_LIVE=1 $(MAKE) world-e2e

# T-33 (M4 done): two friend groups publish, discover, remix and republish,
# end to end. The party server as `npm start` wires it (fake models, $0; a
# scripted lane agent), real Godot for every web build, the remix's world and
# its live patch; five browsers (an admin, group A on desktops, group B's
# guest on a phone and a friend on desktop): passkeys, publish, gallery play,
# recipe, remix, live change, republish, credit chain, export import,
# unpublish, reports, restore. Videos and screenshots in
# app/web/test-results/remix-e2e/. CI job `remix-e2e`.
.PHONY: remix-e2e
remix-e2e: app-test-deps
	for d in server/assets server/auth server/worlds server/gamestore server/gamehost server/livereload server/mergequeue server/gallery server/safety server/remix app/web; do \
	  test -d $$d/node_modules || (cd $$d && npm ci --no-audit --no-fund --loglevel=error) || exit 1; done
	@if [ "$$CI" = "true" ]; then scripts/ci/apt-install.sh --update-only && cd app/web && npx playwright install --with-deps chromium >/dev/null; fi
	cd app/web && VITE_PARTY_SERVER= npx vite build >/dev/null
	g=$$(scripts/ci/install-godot.sh --templates) && test -n "$$g" && cd app/web && GODOT="$$g" npx playwright test -c playwright.remix.config.ts --trace off

# T-33 live variant (manual, Mike-funded, never in CI): the same two-group
# e2e, but Gus's asked change is made by the real harness with a Claude worker
# (at most $1.50, 2 attempts) and both publishes run the real Haiku safety
# checks (well under $1). Under $10 in all. The party chat stays scripted.
# Needs ANTHROPIC_API_KEY; harness-live suite `remix`.
.PHONY: remix-live
remix-live:
	@test -n "$$ANTHROPIC_API_KEY" || (echo "remix-live needs ANTHROPIC_API_KEY" >&2; exit 1)
	BP_REMIX_LIVE=1 $(MAKE) remix-e2e

# T-46 (M5 done, dry, $0): the Godot group publishes and ships for desktop and
# Steam (real Godot desktop exports, the SteamPipe layout, upload skipped),
# then the pre-launch checks in one live session: 2-tap onboarding on a phone,
# /metrics, an injected error at a mock Sentry, legal and licence pages, rate
# limits, a backup mid-session with wipe and restore, `ops preflight` (T-44).
# The party server as `npm start` wires it (fake models). The Roblox group is
# server/engines/roblox/m5-group.test.ts in roblox-test. Videos, screenshots and
# results.json in app/web/test-results/m5-e2e/. CI job `m5-e2e`.
.PHONY: m5-e2e
m5-e2e: app-test-deps
	for d in server/assets server/auth server/worlds server/gamestore server/gamehost server/livereload server/mergequeue server/gallery server/safety server/remix server/backup server/engines server/gates server/flow app/web; do \
	  test -d $$d/node_modules || (cd $$d && npm ci --no-audit --no-fund --loglevel=error) || exit 1; done
	@if [ "$$CI" = "true" ]; then scripts/ci/apt-install.sh --update-only && cd app/web && npx playwright install --with-deps chromium >/dev/null; fi
	cd app/web && VITE_PARTY_SERVER= npx vite build >/dev/null
	g=$$(scripts/ci/install-godot.sh --desktop-templates) && test -n "$$g" && cd app/web && GODOT="$$g" npx playwright test -c playwright.m5.config.ts --trace off

# UI-7 (M6 done): the whole UX journey for a person to watch, $0. The journey
# test (app/web/tests/e2e/journey.spec.ts, also part of web-test) on the mock
# party server: three friends (desktop, phone, laptop) from the landing page to
# the gallery game page, the UX lint (axe, 48 px taps, 360 px) on every screen.
# Writes one screenshot per step (390x844 phone, 1440x900 desktop, plus
# 1280x800 laptop shots named laptop), sheet.png,
# steps.json and journey.mp4 (side by side, needs ffmpeg) to JOURNEY_DIR.
JOURNEY_DIR ?= $(CURDIR)/app/web/test-results/journey
.PHONY: ui-journey
ui-journey:
	test -f packages/board/dist/index.js || (npm ci --no-audit --no-fund --loglevel=error && npm run build)
	test -d app/web/node_modules || (cd app/web && npm ci --no-audit --no-fund --loglevel=error)
	rm -rf "$(JOURNEY_DIR)"
	cd app/web && BP_JOURNEY_DIR="$(JOURNEY_DIR)" npx playwright test tests/e2e/journey.spec.ts --trace off
	scripts/ui/journey-video.sh "$(JOURNEY_DIR)"

# Run the party server locally on :2567 (SQLite in server/app/data/).
.PHONY: app
app:
	test -f packages/board/dist/index.js || (npm ci --no-audit --no-fund --loglevel=error && npm run build)
	test -d server/worlds/node_modules || (cd server/worlds && npm ci --no-audit --no-fund --loglevel=error)
	cd server/app && npm ci --no-audit --no-fund --loglevel=error && npm start

# T-05 studio harness: typecheck, mocked tests (no API key), and the real-Godot
# health check (installs the pinned Godot when CI=true or BP_GODOT_TESTS=1).
TEST_SUITES += harness-test
.PHONY: harness-test
harness-test:
	cd server/harness && npm ci --no-audit --no-fund --loglevel=error
	cd server/harness && npm run typecheck && npm test && npm run test:godot

# Live end to end with real Claude models. Skips without ANTHROPIC_API_KEY.
# Also runs the T-07 live reviewer check (gates-live), so the manual
# harness-live workflow covers both.
.PHONY: harness-live
harness-live: harness-live-core gates-live

# Only the harness's own live tests (real lead, workers, judge): up to ~$20.
.PHONY: harness-live-core
harness-live-core:
	cd server/harness && npm ci --no-audit --no-fund --loglevel=error
	cd server/harness && BP_LIVE=1 npm run test:live

# T-07 gates: typecheck, mocked tests (no API key), and the real-Godot fixture
# tests (each broken change caught at the right gate). Those need Xvfb; on a CI
# runner without it, install it here (the workflow is a protected path).
TEST_SUITES += gates-test
.PHONY: gates-test
gates-test:
	cd server/harness && npm ci --no-audit --no-fund --loglevel=error
	cd server/gates && npm ci --no-audit --no-fund --loglevel=error
	@if [ "$$CI" = "true" ] && ! command -v Xvfb >/dev/null; then \
	  scripts/ci/apt-install.sh -f scripts/ci/display-packages.txt; fi
	cd server/gates && npm run typecheck && npm test && npm run test:godot

# Live reviewer with real Claude: neon pink against a muted style bible is
# rejected. Skips without ANTHROPIC_API_KEY.
.PHONY: gates-live
gates-live:
	cd server/harness && npm ci --no-audit --no-fund --loglevel=error
	cd server/gates && npm ci --no-audit --no-fund --loglevel=error
	cd server/gates && BP_LIVE=1 npm run test:live

# T-06 question flow: typecheck and scripted-answer tests with mocked models.
# Its plan dry run calls the harness CLI, so it needs the harness's packages.
TEST_SUITES += flow-test
.PHONY: flow-test
flow-test:
	test -d server/harness/node_modules || (cd server/harness && npm ci --no-audit --no-fund --loglevel=error)
	cd server/flow && npm ci --no-audit --no-fund --loglevel=error
	cd server/flow && npm run typecheck && npm test

# Live: Sonnet phrases the questions, Opus writes the brief. Skips without ANTHROPIC_API_KEY.
.PHONY: flow-live
flow-live:
	cd server/flow && npm ci --no-audit --no-fund --loglevel=error
	cd server/flow && npm run test:live

# T-08 end to end: `studio new "<idea>"` with fake models and a fake kit copy
# (pipeline order, budget, deadline, failure reports). No API key, no Godot.
TEST_SUITES += e2e-test
.PHONY: e2e-test
e2e-test:
	test -d server/harness/node_modules || (cd server/harness && npm ci --no-audit --no-fund --loglevel=error)
	test -d server/gates/node_modules || (cd server/gates && npm ci --no-audit --no-fund --loglevel=error)
	test -d server/flow/node_modules || (cd server/flow && npm ci --no-audit --no-fund --loglevel=error)
	cd server/e2e && npm ci --no-audit --no-fund --loglevel=error
	cd server/e2e && npm run typecheck && npm test

# One sentence to a playable web build, live (real models; costs up to the game
# budget, default $8). Usage: make studio IDEA="a cozy game where you grow glowing mushrooms"
.PHONY: studio
studio:
	test -d server/harness/node_modules || (cd server/harness && npm ci --no-audit --no-fund --loglevel=error)
	test -d server/gates/node_modules || (cd server/gates && npm ci --no-audit --no-fund --loglevel=error)
	test -d server/flow/node_modules || (cd server/flow && npm ci --no-audit --no-fund --loglevel=error)
	cd server/e2e && npm ci --no-audit --no-fund --loglevel=error
	server/e2e/bin/studio.mjs new "$(IDEA)" $(STUDIO_ARGS)

# T-12 buddy agent: typecheck and scripted conversations with mocked models.
# Imports the T-06 flow (server/flow) and the T-09 packages (root workspace).
TEST_SUITES += buddy-test
.PHONY: buddy-test
buddy-test:
	test -f packages/board/dist/index.js || (npm ci --no-audit --no-fund --loglevel=error && npm run build)
	test -d server/flow/node_modules || (cd server/flow && npm ci --no-audit --no-fund --loglevel=error)
	cd server/agents/buddy && npm ci --no-audit --no-fund --loglevel=error
	cd server/agents/buddy && npm run typecheck && npm test

# Live: real Haiku and Sonnet, two friends, under $1. Skips without ANTHROPIC_API_KEY.
# Also harness-live.yml `suite: buddy` (T-15).
.PHONY: buddy-live
buddy-live:
	test -f packages/board/dist/index.js || (npm ci --no-audit --no-fund --loglevel=error && npm run build)
	test -d server/flow/node_modules || (cd server/flow && npm ci --no-audit --no-fund --loglevel=error)
	cd server/agents/buddy && npm ci --no-audit --no-fund --loglevel=error
	cd server/agents/buddy && npm run test:live

# T-13 Director: typecheck, mocked-model scenarios for every group mode (real
# Board logic, fake timers) and guardrail tests. Writes GameSoul.md with the
# T-06 flow (server/flow) and imports the T-09 packages (root workspace).
TEST_SUITES += director-test
.PHONY: director-test
director-test:
	test -f packages/board/dist/index.js || (npm ci --no-audit --no-fund --loglevel=error && npm run build)
	test -d server/flow/node_modules || (cd server/flow && npm ci --no-audit --no-fund --loglevel=error)
	cd server/agents/director && npm ci --no-audit --no-fund --loglevel=error
	cd server/agents/director && npm run typecheck && npm test

# Live: real Opus merges, inspire pitches and the GameSoul brief, under $2.
# Skips without ANTHROPIC_API_KEY. Also harness-live.yml `suite: director` (T-15).
.PHONY: director-live
director-live:
	test -f packages/board/dist/index.js || (npm ci --no-audit --no-fund --loglevel=error && npm run build)
	test -d server/flow/node_modules || (cd server/flow && npm ci --no-audit --no-fund --loglevel=error)
	cd server/agents/director && npm ci --no-audit --no-fund --loglevel=error
	cd server/agents/director && npm run test:live

# T-14 realize together: typecheck, mocked scenarios on the real Board logic,
# and one real `harness run --fake` dry run on a copy of games/smoke.
# Imports the T-06 flow, the T-05 harness CLI and the T-09 packages.
TEST_SUITES += producer-test
.PHONY: producer-test
producer-test:
	test -f packages/board/dist/index.js || (npm ci --no-audit --no-fund --loglevel=error && npm run build)
	test -d server/flow/node_modules || (cd server/flow && npm ci --no-audit --no-fund --loglevel=error)
	test -d server/harness/node_modules || (cd server/harness && npm ci --no-audit --no-fund --loglevel=error)
	# The remix licence check (T-52c) pulls in server/safety, which needs its own SDK install.
	test -d server/safety/node_modules || (cd server/safety && npm ci --no-audit --no-fund --loglevel=error)
	cd server/agents/producer && npm ci --no-audit --no-fund --loglevel=error
	cd server/agents/producer && npm run typecheck && npm test

# Live: real Sonnet (Art Director) and Opus (Producer), three friends, capped at $1.
# Skips without ANTHROPIC_API_KEY. Also harness-live.yml `suite: producer` (T-15).
.PHONY: producer-live
producer-live:
	test -f packages/board/dist/index.js || (npm ci --no-audit --no-fund --loglevel=error && npm run build)
	test -d server/flow/node_modules || (cd server/flow && npm ci --no-audit --no-fund --loglevel=error)
	cd server/agents/producer && npm ci --no-audit --no-fund --loglevel=error
	cd server/agents/producer && npm run test:live

# T-16 playtest feedback loop: versions and rollback in git (real git in a
# temp folder), the Director's next sprint from notes (built-in and mocked
# Opus), the playtest conversation with a mocked Haiku consent reader, and the
# sprint through T-14's approval into the harness queue (fake harness).
TEST_SUITES += feedback-test
.PHONY: feedback-test
feedback-test:
	test -f packages/board/dist/index.js || (npm ci --no-audit --no-fund --loglevel=error && npm run build)
	for d in server/flow server/agents/buddy server/agents/producer; do \
	  test -d $$d/node_modules || (cd $$d && npm ci --no-audit --no-fund --loglevel=error) || exit 1; done
	cd server/agents/feedback && npm ci --no-audit --no-fund --loglevel=error
	cd server/agents/feedback && npm run typecheck && npm test

# Live party: three scripted friends on the real party server with real Claude
# behind every agent and a dry build, capped under $5 (tests/live in server/app).
# Skips without ANTHROPIC_API_KEY. Also harness-live.yml `suite: party` (T-15).
.PHONY: party-live
party-live:
	test -f packages/board/dist/index.js || (npm ci --no-audit --no-fund --loglevel=error && npm run build)
	for d in server/flow server/harness server/assets server/agents/buddy server/agents/director server/agents/producer server/agents/feedback server/app; do \
	  test -d $$d/node_modules || (cd $$d && npm ci --no-audit --no-fund --loglevel=error) || exit 1; done
	cd server/app && npm run test:live

# T-25 asset router: typecheck, router/budget/manifest/provider/placeholder
# tests, a keyless realize run with three style frames on the Board (imports
# the T-14 producer, T-06 flow and T-09 packages), and a real Godot import of
# every asset kind (installs the pinned Godot when CI=true or BP_GODOT_TESTS=1).
TEST_SUITES += assets-test
.PHONY: assets-test
assets-test:
	test -f packages/board/dist/index.js || (npm ci --no-audit --no-fund --loglevel=error && npm run build)
	test -d server/flow/node_modules || (cd server/flow && npm ci --no-audit --no-fund --loglevel=error)
	test -d server/harness/node_modules || (cd server/harness && npm ci --no-audit --no-fund --loglevel=error)
	test -d server/agents/producer/node_modules || (cd server/agents/producer && npm ci --no-audit --no-fund --loglevel=error)
	test -d server/safety/node_modules || (cd server/safety && npm ci --no-audit --no-fund --loglevel=error)
	cd server/assets && npm ci --no-audit --no-fund --loglevel=error
	cd server/assets && npm run typecheck && npm test && npm run test:godot

# Live: three real style frames with whichever image key exists (OPENAI_API_KEY,
# else FAL_KEY), under $1. Skips without either key. harness-live suite `assets`.
.PHONY: assets-live
assets-live:
	test -d server/flow/node_modules || (cd server/flow && npm ci --no-audit --no-fund --loglevel=error)
	cd server/assets && npm ci --no-audit --no-fund --loglevel=error
	cd server/assets && npm run test:live

# T-54 worker eval suite (tools/worker-eval, evals/worker). Dry, in `ci` as
# its own job: typecheck, unit tests, then every hidden verifier on real
# Godot must pass on its task's reference solution and fail on the base game.
.PHONY: worker-eval-test
worker-eval-test:
	cd server/harness && npm ci --no-audit --no-fund --loglevel=error
	cd server/gates && npm ci --no-audit --no-fund --loglevel=error
	cd server/engines && npm ci --no-audit --no-fund --loglevel=error
	cd tools/worker-eval && npm ci --no-audit --no-fund --loglevel=error
	cd tools/worker-eval && npm run typecheck && npm test
	cd tools/worker-eval && node bin/worker-eval.mjs validate

# The sweep: real lead, workers and gates on every task (or TASKS=a,b), then
# the hidden verifiers. Costs money (about $10 a sweep): run it from the
# manual worker-eval workflow, never from `ci`. MODEL and EFFORT override the
# worker's; MAX_USD stops starting tasks past that spend (default 15).
#
# T-95: TASKS=wrong-set runs no worker. It measures the REAL reviewers on
# T-92's wrong-change set instead: export the set (verifier labels), the $0
# replay with the classic reviewer's input recorded, then `set-judge` asks the
# classic reviewer and the code-first judge about every attempt the code gates
# accept, stopping at MAX_USD (default here 5). Results in OUT/summary.md and
# the job log; the set folder is OUT, so the workflow uploads it.
.PHONY: worker-eval
worker-eval:
	cd server/harness && npm ci --no-audit --no-fund --loglevel=error
	cd server/gates && npm ci --no-audit --no-fund --loglevel=error
	cd server/engines && npm ci --no-audit --no-fund --loglevel=error
	cd tools/worker-eval && npm ci --no-audit --no-fund --loglevel=error
ifeq ($(TASKS),wrong-set)
	cd tools/worker-eval && node bin/worker-eval.mjs wrong-set --out "$(abspath $(or $(OUT),build/worker-eval/run))" --jobs 2 || true
	cd tools/worker-eval && node bin/worker-eval.mjs replay --run "$(abspath $(or $(OUT),build/worker-eval/run))" \
	  --out "$(abspath build/gates-replay/set-judge)" --reviewer classic --judge pass --record --jobs 2
	cd tools/worker-eval && node bin/worker-eval.mjs wrong-set-score --run "$(abspath $(or $(OUT),build/worker-eval/run))" \
	  --replay "$(abspath build/gates-replay/set-judge)" || true
	cp build/gates-replay/set-judge/set-summary.md "$(abspath $(or $(OUT),build/worker-eval/run))/summary.md"
	cd tools/worker-eval && node bin/worker-eval.mjs set-judge --run "$(abspath $(or $(OUT),build/worker-eval/run))" \
	  --replay "$(abspath build/gates-replay/set-judge)" --max-usd "$(or $(MAX_USD),5)" --summary "$(abspath $(or $(OUT),build/worker-eval/run))/summary.md"
	cp build/gates-replay/set-judge/set-judge.json "$(abspath $(or $(OUT),build/worker-eval/run))/"
else ifeq ($(TASKS),blind-contracts)
	# T-95 blind test: the lead model writes every task's contract from the request alone (paid,
	# MAX_USD cap), then the wrong-change set is replayed with those contracts ($0).
	cd tools/worker-eval && node bin/worker-eval.mjs contract-write --out "$(abspath $(or $(OUT),build/worker-eval/run))/contracts" \
	  --max-usd "$(or $(MAX_USD),5)" --jobs 2
	cd tools/worker-eval && node bin/worker-eval.mjs wrong-set --out "$(abspath $(or $(OUT),build/worker-eval/run))/set" \
	  --contracts-dir "$(abspath $(or $(OUT),build/worker-eval/run))/contracts" --jobs 2 || true
	cd tools/worker-eval && node bin/worker-eval.mjs replay --run "$(abspath $(or $(OUT),build/worker-eval/run))/set" \
	  --out "$(abspath build/gates-replay/blind)" --judge pass --jobs 2
	cd tools/worker-eval && node bin/worker-eval.mjs wrong-set-score --run "$(abspath $(or $(OUT),build/worker-eval/run))/set" \
	  --replay "$(abspath build/gates-replay/blind)" || true
	cp build/gates-replay/blind/set-summary.md "$(abspath $(or $(OUT),build/worker-eval/run))/summary.md"
else
	cd tools/worker-eval && node bin/worker-eval.mjs run \
	  $(if $(TASKS),--tasks "$(TASKS)") $(if $(MODEL),--model "$(MODEL)") \
	  $(if $(EFFORT),--effort "$(EFFORT)") $(if $(LABEL),--label "$(LABEL)") \
	  $(if $(MAX_USD),--max-usd "$(MAX_USD)") $(if $(OUT),--out "$(abspath $(OUT))")
endif

# Re-judge a sweep's stored evidence bundles with the current reviewer
# prompt, no worker re-run (about $0.10 a bundle): make reviewer-rejudge RUN=build/worker-eval/<run>
.PHONY: reviewer-rejudge
reviewer-rejudge:
	@test -n "$(RUN)" || { echo "usage: make reviewer-rejudge RUN=build/worker-eval/<run>"; exit 2; }
	cd server/harness && npm ci --no-audit --no-fund --loglevel=error
	cd server/gates && npm ci --no-audit --no-fund --loglevel=error
	cd server/engines && npm ci --no-audit --no-fund --loglevel=error
	cd tools/worker-eval && npm ci --no-audit --no-fund --loglevel=error
	cd tools/worker-eval && node bin/worker-eval.mjs rejudge --run "$(abspath $(RUN))"

# T-93: the $0 gate replay. Re-runs the current gates (build, playtest, the
# code-first verdict with an offline judge) on a sweep's stored attempt copies
# and prints precision / recall against the hidden verifiers. No model calls.
#   make gates-replay RUN=build/worker-eval/run        a sweep folder
#   make gates-replay SWEEP=<Actions run id>           downloads its worker-eval-run artifact (gh)
# REPEAT=n reruns each attempt (flaky, pass^n); JUDGE=stored|pass|fail;
# REVIEWER=code-first|classic; TASKS=a,b; JOBS=n; OUT=dir.
.PHONY: gates-replay
gates-replay:
	@test -n "$(RUN)$(SWEEP)" || { echo "usage: make gates-replay RUN=<sweep dir> | SWEEP=<Actions run id>"; exit 2; }
	$(if $(SWEEP),rm -rf build/gates-replay/sweep-$(SWEEP) && gh run download $(SWEEP) -n worker-eval-run -D build/gates-replay/sweep-$(SWEEP))
	cd server/harness && npm ci --no-audit --no-fund --loglevel=error
	cd server/gates && npm ci --no-audit --no-fund --loglevel=error
	cd server/engines && npm ci --no-audit --no-fund --loglevel=error
	cd tools/worker-eval && npm ci --no-audit --no-fund --loglevel=error
	cd tools/worker-eval && node bin/worker-eval.mjs replay --run "$(abspath $(or $(RUN),build/gates-replay/sweep-$(SWEEP)))" \
	  $(if $(REPEAT),--repeat "$(REPEAT)") $(if $(JUDGE),--judge "$(JUDGE)") $(if $(REVIEWER),--reviewer "$(REVIEWER)") \
	  $(if $(TASKS),--tasks "$(TASKS)") $(if $(JOBS),--jobs "$(JOBS)") $(if $(OUT),--out "$(abspath $(OUT))")

# T-92: the wrong-change set (evals/worker/tasks/<id>/attempts/: a correct
# reference and 1 or 2 wrong changes per task) through the same $0 replay.
# Labels each attempt with its hidden verifier (fails on a label mismatch),
# writes it as a sweep folder, replays it with T-93's gates-replay, then scores
# precision / recall and catches per flaw kind (set-summary.md). Real Godot,
# about 45 min with JOBS=2. TASKS, REPEAT, JUDGE, REVIEWER, JOBS as above.
# BAR=1 (T-95) makes it the acceptance test for a gate change: it fails
# unless recall is 100% and precision at least 95% (decision 0095).
# Each task's contract.json (T-95, the plan's checks) goes to the gates.
# The held-out attempts (attempts/held-*) are left out unless asked for:
# ATTEMPTS=reference,held- scores only them (slug prefixes), and
# CONTRACTS_DIR=evals/worker/blind-contracts/v2 replays the blind v2 contracts.
.PHONY: gates-replay-set
gates-replay-set:
	cd server/harness && npm ci --no-audit --no-fund --loglevel=error
	cd server/gates && npm ci --no-audit --no-fund --loglevel=error
	cd server/engines && npm ci --no-audit --no-fund --loglevel=error
	cd tools/worker-eval && npm ci --no-audit --no-fund --loglevel=error
	cd tools/worker-eval && node bin/worker-eval.mjs wrong-set --out "$(abspath build/gates-replay/set)" \
	  $(if $(TASKS),--tasks "$(TASKS)") $(if $(JOBS),--jobs "$(JOBS)") \
	  $(if $(ATTEMPTS),--attempts "$(ATTEMPTS)") $(if $(CONTRACTS_DIR),--contracts-dir "$(abspath $(CONTRACTS_DIR))")
	$(MAKE) gates-replay RUN=build/gates-replay/set OUT=$(or $(OUT),build/gates-replay/set-out)
	cd tools/worker-eval && node bin/worker-eval.mjs wrong-set-score --run "$(abspath build/gates-replay/set)" \
	  --replay "$(abspath $(or $(OUT),build/gates-replay/set-out))" $(if $(BAR),--bar)
