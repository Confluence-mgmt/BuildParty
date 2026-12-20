# Task files

One file per task. A worker reads `docs/PROGRESS.md`, then its task file,
and does nothing outside it. Progress notes go in `docs/progress/T-xx.md`. Template:

```markdown
# T-xx: title

- Wave: n · Depends on: T-yy · Milestone: M0 or M1
- Allowed protected paths: (none) or a comma list such as vendor/, .github/workflows/

## Goal
## Files
## Acceptance checks (each becomes a test or CI step, written first)
## Out of scope
```

The `Allowed protected paths:` line is read by `.claude/hooks/guard.py`.

## Index

Every new task file adds a line here in sorted position (never at the end),
or `ci` and `docs` fail. `make docs-fix` sorts it and adds missing lines.

- [T-01-scaffold.md](T-01-scaffold.md): T-01: Scaffold the repo
- [T-02-godot-ci.md](T-02-godot-ci.md): T-02: Godot headless CI
- [T-03-vendor.md](T-03-vendor.md): T-03: Vendor Summer skills and templates plus the Genex Godot plugin
- [T-04-preview.md](T-04-preview.md): T-04: Hosted web preview per merge
- [T-04b-preview-deploy-proof.md](T-04b-preview-deploy-proof.md): T-04b: Prove the Cloudflare preview deploy
- [T-05-harness.md](T-05-harness.md): T-05: Agent harness (lead plus workers, sandbox, judge)
- [T-05b-ci-followups.md](T-05b-ci-followups.md): T-05b: Live harness workflow, Godot cache and checksum pins
- [T-06-question-flow.md](T-06-question-flow.md): T-06: Solo question flow that writes GameSoul.md
- [T-07-gates.md](T-07-gates.md): T-07: Reviewer and playtester gates in the product
- [T-08-e2e.md](T-08-e2e.md): T-08: End to end, from idea to a hosted playable game
- [T-08b-live-runs.md](T-08b-live-runs.md): T-08b: Live studio runs and the M1 sign-off
- [T-08c-input-demos.md](T-08c-input-demos.md): T-08c: input demos so the playtester can see a mechanic work (dry only)
- [T-09-protocol-board.md](T-09-protocol-board.md): T-09: shared protocol and Board core library
- [T-10-party-server.md](T-10-party-server.md): T-10: party server (Colyseus PartyRoom, persistence, invites)
- [T-11-web-client.md](T-11-web-client.md): T-11: web client (join, lobby, Board, buddy chat)
- [T-12-buddy.md](T-12-buddy.md): T-12: buddy agent (one per friend)
- [T-13-director.md](T-13-director.md): T-13: Director agent and group modes (ideate together)
- [T-14-realize.md](T-14-realize.md): T-14: realize together (questions, style vote, lanes, plan approval)
- [T-15-integration.md](T-15-integration.md): T-15: wire M2 together, with a three-friend end-to-end test
- [T-15b-director-handoff.md](T-15b-director-handoff.md): T-15b: Director hand-off fixes
- [T-15c-apt-flake.md](T-15c-apt-flake.md): T-15c: fix the CI apt 403 flake
- [T-15d-reload-ci-flake.md](T-15d-reload-ci-flake.md): T-15d: fix the flaky real-Godot checks blocking main
- [T-15e-ci-speed.md](T-15e-ci-speed.md): T-15e: make CI fast and stop wasted runs
- [T-15f-callout-e2e-flake.md](T-15f-callout-e2e-flake.md): T-15f: fix the call-out sheet flake in the world e2e
- [T-15g-ci-graph-red-main.md](T-15g-ci-graph-red-main.md): T-15g: fix main's red CI graph test
- [T-15h-makefile-conflicts.md](T-15h-makefile-conflicts.md): T-15h: stop Makefile merge conflicts between PRs
- [T-15i-main-guard.md](T-15i-main-guard.md): T-15i: guard main and give urgent CI runs every runner (incident, small)
- [T-16-feedback.md](T-16-feedback.md): T-16: playtest feedback loop and version rollback
- [T-17-deploy-readiness.md](T-17-deploy-readiness.md): T-17: Deploy readiness (Docker image, compose, deploy workflow)
- [T-18-netcode.md](T-18-netcode.md): T-18: game netcode foundation (Net autoload + multiplayer smoke)
- [T-19-kits.md](T-19-kits.md): T-19: multiplayer genre kits
- [T-20-hot-reload.md](T-20-hot-reload.md): T-20: hot reload into the live world
- [T-20b-live-wiring.md](T-20b-live-wiring.md): T-20b: wire hot reload into the party server and players' worlds
- [T-20c-restart-readiness.md](T-20c-restart-readiness.md): T-20c: a build that starts and then crashes is never announced live
- [T-20d-auto-reconnect.md](T-20d-auto-reconnect.md): T-20d: players auto-reconnect after a rollback or world crash
- [T-21-callouts.md](T-21-callouts.md): T-21: call-outs ("that's not how I imagined it")
- [T-22-gamehost.md](T-22-gamehost.md): T-22: game server manager + hosting adapters
- [T-23-merge-queue.md](T-23-merge-queue.md): T-23: live merge queue for many lanes at once
- [T-24-worlds.md](T-24-worlds.md): T-24: persistent worlds (save, sleep, continue tomorrow)
- [T-24b-kit-worlds.md](T-24b-kit-worlds.md): T-24b: persistent worlds on the multiplayer kits
- [T-24c-arena-flake.md](T-24c-arena-flake.md): T-24c: fix the flaky arena save test, and harden call-out tests
- [T-24d-ticket-identity.md](T-24d-ticket-identity.md): T-24d: game servers derive member identity from the world ticket, never from the client
- [T-24e-join-reliability.md](T-24e-join-reliability.md): T-24e: join reliability, short-lived world tickets, limiter gaps
- [T-25-assets.md](T-25-assets.md): T-25: asset router (2D first) and real style frames
- [T-26-world-e2e.md](T-26-world-e2e.md): T-26: M3 integration: three friends build live, end to end
- [T-26b-secrets.md](T-26b-secrets.md): T-26b: game processes never see app secrets, plus four small fixes
- [T-26c-game-isolation.md](T-26c-game-isolation.md): T-26c: party game code runs isolated from the app (own uid and namespaces)
- [T-26d-export-presets.md](T-26d-export-presets.md): T-26d: server-owned export presets and a sandboxed build origin
- [T-26e-harness-sandbox.md](T-26e-harness-sandbox.md): T-26e: the studio harness sandbox sees only its workspace
- [T-26f-world-models.md](T-26f-world-models.md): T-26f: licensed 3D models run in live worlds, safely
- [T-26g-sandbox-env-network.md](T-26g-sandbox-env-network.md): T-26g: close the sandbox's env and network holes
- [T-27-accounts.md](T-27-accounts.md): T-27: accounts (passkeys) + claiming guest identities
- [T-27b-deploy-safe-origin.md](T-27b-deploy-safe-origin.md): T-27b: deploy-safe origin for accounts
- [T-28-game-store.md](T-28-game-store.md): T-28: game store (one git repo per game) + export
- [T-29-gallery.md](T-29-gallery.md): T-29: gallery and recipe pages
- [T-30-remix.md](T-30-remix.md): T-30: remix a public game as your base
- [T-30b-remix-snapshot.md](T-30b-remix-snapshot.md): T-30b: remix leaks private files and private world saves (real bugs)
- [T-31-publish-safety.md](T-31-publish-safety.md): T-31: publish safety, content levels, reports
- [T-31b-gallery-safety-fixes.md](T-31b-gallery-safety-fixes.md): T-31b: gallery and safety bug fixes
- [T-32a-security.md](T-32a-security.md): T-32a: security hardening (accounts, game host, call-outs, game store)
- [T-32b-edge-cases-budget.md](T-32b-edge-cases-budget.md): T-32b: session edge cases + cost visibility
- [T-32c-budget-gaps.md](T-32c-budget-gaps.md): T-32c: budget accounting gaps (follow-up to T-32b)
- [T-33-m4-e2e.md](T-33-m4-e2e.md): T-33: M4 integration: publish, discover, remix, republish
- [T-34-engine-adapter.md](T-34-engine-adapter.md): T-34: engine adapter interface (Godot first, no behaviour change)
- [T-35-roblox-toolchain.md](T-35-roblox-toolchain.md): T-35: Roblox toolchain, smoke place and RobloxAdapter
- [T-35b-roblox-gate-fixes.md](T-35b-roblox-gate-fixes.md): T-35b: close the Roblox test-gate hole and the kits' rejoin bugs
- [T-36-roblox-kits.md](T-36-roblox-kits.md): T-36: Roblox starter kits (obby, arena, tycoon)
- [T-37-roblox-agents.md](T-37-roblox-agents.md): T-37: Roblox agents, reviewer evidence, Open Cloud adapters (off until keys)
- [T-38-roblox-group-flow.md](T-38-roblox-group-flow.md): T-38: Roblox in the group flow
- [T-39-observability.md](T-39-observability.md): T-39: observability
- [T-40-backups.md](T-40-backups.md): T-40: backups + restore drill
- [T-41-rate-limits.md](T-41-rate-limits.md): T-41: rate-limit and abuse audit across all routes
- [T-42-legal.md](T-42-legal.md): T-42: legal and licence pages (drafts for Mike's lawyer)
- [T-43-onboarding.md](T-43-onboarding.md): T-43: onboarding and first-run polish
- [T-44-launch-readiness.md](T-44-launch-readiness.md): T-44: launch readiness (deploy config + Mike's checklist)
- [T-45-steam-desktop.md](T-45-steam-desktop.md): T-45: Steam-ready desktop exports (upload off until Mike's keys)
- [T-46-m5-e2e.md](T-46-m5-e2e.md): T-46: M5 end to end (dry, no spend)
- [T-47-real-workers.md](T-47-real-workers.md): T-47: real AI workers build the game inside a party
- [T-48-usage-not-budget.md](T-48-usage-not-budget.md): T-48: show usage, not budget (no money talk to players)
- [T-49-docs-rule.md](T-49-docs-rule.md): T-49: make "document everything" a repo rule
- [T-49b-docs-indexes.md](T-49b-docs-indexes.md): T-49b: conflict-free docs indexes and a fast docs check
- [T-49c-progress-note-gate.md](T-49c-progress-note-gate.md): T-49c: CI requires each PR's own progress note; safe link rewrite
- [T-50-voice.md](T-50-voice.md): T-50: voice buddies
- [T-51-lane-disagreements.md](T-51-lane-disagreements.md): T-51: lane disagreements follow the spec (owners, then leader or vote)
- [T-51b-live-conflicts.md](T-51b-live-conflicts.md): T-51b: lane conflicts in the live party (Director + Board conflict card)
- [T-51c-conflict-edge-cases.md](T-51c-conflict-edge-cases.md): T-51c: conflict-card edge cases (undoable default picks, ownerless sides, restart)
- [T-52-asset-catalog.md](T-52-asset-catalog.md): T-52: free asset catalog + search and import tools (library first, no keys)
- [T-52b-licence-enforcement.md](T-52b-licence-enforcement.md): T-52b: licence enforcement at publish and remix + bring your own assets
- [T-52c-library-models-publish.md](T-52c-library-models-publish.md): T-52c: library models pass the publish licence check
- [T-53-role-profiles.md](T-53-role-profiles.md): T-53: specialist role profiles, kept only if they win an A/B
- [T-54-worker-eval.md](T-54-worker-eval.md): T-54: worker eval suite (measure before spending)
- [T-54b-worker-eyes.md](T-54b-worker-eyes.md): T-54b: give the worker eyes, repair instead of restart, kit cards
- [T-54c.md](T-54c.md): T-54c: "code decides" reviewer, calibrated on eval data
- [T-54d-playtest-player-lookup.md](T-54d-playtest-player-lookup.md): T-54d: the playtest gate finds a late-spawning player, never its container
- [T-54e-infra-error-demo-evidence.md](T-54e-infra-error-demo-evidence.md): T-54e: real workers pass their self-check (infra_error, shared engine config, demos as evidence)
- [T-55-persona-playtests.md](T-55-persona-playtests.md): T-55: persona playtest agents
- [T-90-sunday-handoff.md](T-90-sunday-handoff.md): T-90: write the Sunday resume handoff (docs only, S)
- [T-91-reliability-research.md](T-91-reliability-research.md): T-91: research how AI game agents get reliable results (docs only, S)
- [T-92-wrong-change-eval.md](T-92-wrong-change-eval.md): T-92: a wrong-change eval set and a $0 gates replay (M)
- [T-93-gates-replay.md](T-93-gates-replay.md): T-93: $0 gate replay on stored eval attempts (S to M)
- [T-94-party-runs.md](T-94-party-runs.md): T-94: ten varied live party runs, idea to a live game
- [T-95-gates-catch-wrong.md](T-95-gates-catch-wrong.md): T-95: make the gates catch wrong changes (M)
- [T-96-real-role-models.md](T-96-real-role-models.md): T-96: real role models in the party runs (M)
- [T-97-ci-flakes.md](T-97-ci-flakes.md): T-97: fix the root causes of flaky CI tests (M)
- [T-98-friends-first.md](T-98-friends-first.md): T-98: friends' changes first, and call-out checks of the plain ask (S)
- [UI-1-design-system.md](UI-1-design-system.md): UI-1: design system + Party Room shell
- [UI-2-lobby-chat.md](UI-2-lobby-chat.md): UI-2: invite, lobby, buddy chat
- [UI-3-board-style-vote.md](UI-3-board-style-vote.md): UI-3: Board + style vote (hidden, timed votes)
- [UI-4-plan-build-lanes.md](UI-4-plan-build-lanes.md): UI-4: plan approval + build lanes
- [UI-5-play-world.md](UI-5-play-world.md): UI-5: play, feedback, live world
- [UI-6-landing-gallery.md](UI-6-landing-gallery.md): UI-6: landing, gallery, remix pages, admin restyle
- [UI-7-ux-journey.md](UI-7-ux-journey.md): UI-7: UX end to end re-record + journey video
- [UI-8-asset-browser.md](UI-8-asset-browser.md): UI-8: "pick a character, then change it": asset browser + real style frames
- [UI-9-ux-backlog-fixes.md](UI-9-ux-backlog-fixes.md): UI-9: fix the UX backlog's high and medium rows
- [UI-10-ux-backlog-low-rows.md](UI-10-ux-backlog-low-rows.md): UI-10: fix the UX backlog's three low rows
