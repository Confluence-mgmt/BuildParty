# BuildParty docs

The index of every doc in this folder. Rule (CLAUDE.md, decision
[0049](decisions/0049-docs-rule.md)): every markdown file under `docs/` is
linked here or from a README.md in its own folder that is linked here.
`tests/test_docs.py` fails `ci` otherwise. Memory and chat are not
documentation.

## Start here

- [spec.md](spec.md): the product spec, source of truth
- [PROGRESS.md](PROGRESS.md): what is done, in progress and next (generated from [progress/](progress/), one file per task)
- [architecture.md](architecture.md): one-page system map, netcode decision, lane disagreements
- [handoff/2026-12-18-resume.md](handoff/2026-12-18-resume.md): **resume here** after the Dec 18 pause: roadmap, open PRs, first 10 steps
- [launch.md](launch.md): launch plan; "Needs Mike" lists every Mike-only item
- [spend-log.md](spend-log.md): every paid live run, against the $200 line
- [worker-eval-results.md](worker-eval-results.md): worker eval sweeps, pass@1 and reviewer agreement (baseline for T-54b/c)

## Features

One page per shipped area: what it does, how it works, how to test it, limits, borrowed from.

- [Accounts](features/accounts.md)
- [AI workers in the party](features/ai-workers.md)
- [Asset browser ("pick a character, then change it")](features/asset-browser.md)
- [Assets](features/assets.md)
- [Backups](features/backups.md)
- [Board](features/board.md)
- [Buddies](features/buddies.md)
- [Call-outs](features/call-outs.md)
- [CI](features/ci.md)
- [Director](features/director.md)
- [Docs process](features/docs-process.md)
- [Engines](features/engines.md)
- [Gallery](features/gallery.md)
- [Game isolation](features/game-isolation.md)
- [Gates](features/gates.md)
- [Harness](features/harness.md)
- [Harness sandbox](features/harness-sandbox.md)
- [Hot reload](features/hot-reload.md)
- [Kits](features/kits.md)
- [Launch readiness (deploy, migrations, preflight)](features/launch.md)
- [M5 end to end (dry)](features/m5-e2e.md)
- [Merge queue and lane disagreements](features/merge-queue.md)
- [Live world](features/live-world.md)
- [Lobby, invite and buddy chat](features/lobby-and-chat.md)
- [Observability](features/observability.md)
- [Party](features/party.md)
- [Persona playtests](features/persona-playtests.md)
- [Persistence](features/persistence.md)
- [Plan approval and build lanes](features/plan-and-build.md)
- [Playtest](features/playtest.md)
- [Realize](features/realize.md)
- [Remix](features/remix.md)
- [Roblox agents, review and publishing](features/roblox-agents.md)
- [Roblox in the group flow](features/roblox-group-flow.md)
- [Roblox starter kits](features/roblox-kits.md)
- [Role profiles (specialist workers)](features/roles.md)
- [Safety](features/safety.md)
- [Steam and desktop builds](features/steam.md)
- [UI: design system and Party Room shell](features/ui.md)
- [Usage (was budget)](features/usage.md)
- [Voice buddies](features/voice.md)
- [Worker eval](features/worker-eval.md)

## Research

Short notes on what shipped products do, written before a task builds on it.

- [research/role-models.md](research/role-models.md): role models (Director, Producer, buddies) in shipped products (T-96)

## Work records

- [tasks/README.md](tasks/README.md): every task file
- [decisions/README.md](decisions/README.md): every decision
- [debug-log.md](debug-log.md): error signatures and fixes (debugger loop)
- [ux-backlog.md](ux-backlog.md): UX rough edges left after M6 (screen, issue, severity), from the UI-7 journey
- [ux-findings/README.md](ux-findings/README.md): persona playtest reports (T-55)

## Reference

- [research/reliability-best-practices.md](research/reliability-best-practices.md): how AI game agents get reliable results; 8 ranked gate and harness changes (T-91)
- [protocol.md](protocol.md): party protocol, generated from `packages/protocol`
- [deploy.md](deploy.md): the Docker image, compose and Fly
- [ops/backup.md](ops/backup.md): backups and restore
- [ops/routes.md](ops/routes.md): every route and its rate limit class
- [policy/content.md](policy/content.md): content policy for publishing
- [ui/design-system.md](ui/design-system.md): tokens, primitives and the Party Room shell (UI-1)

## Legal drafts (need lawyer review)

- [legal/README.md](legal/README.md): what each page is
- [legal/terms.md](legal/terms.md), [legal/privacy.md](legal/privacy.md),
  [legal/ai-content.md](legal/ai-content.md),
  [legal/acceptable-use.md](legal/acceptable-use.md),
  [legal/cookies.md](legal/cookies.md), [legal/QUESTIONS.md](legal/QUESTIONS.md)
