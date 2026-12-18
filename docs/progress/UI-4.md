## UI-4: plan approval + build lanes

### Done

UI-4 (wave 2b of the UI overhaul, hybrid UI spec rows 6 and 7) is done: the
plan view shows lane cards in owner colours with a goal and task count, an
ETA ("about 10 minutes", the harness estimate when there is one), T-48's usage
note for the host, the ready-check row, **I'm in** for friends and **Lock it
in** for the host (the leader in leader mode); everyone mode locks only once
every connected friend is in, leader and inspire modes at any time; **Send
back with a note** revises through T-14. After the lock the Stage shows the
build Kanban (Queued, Building, Testing, Ready) of lane cards with a status
line, a mini progress bar, a ChangesChip with a plain-language list, "Playtest
bot passed ✓", and the live preview at 40% on desktop, a tab on phones.
Server: `Party.ready`, messages `ready` and `lock-plan`, Board `setReady` /
`readyCheck` / `lockPlan`, `RealizeSession.lockPlan`; Task fields `progress`,
`changes`, `etaMin` agreed with T-47. Feature page
[plan-and-build.md](../features/plan-and-build.md), decision
[0061d](../decisions/0061d-ready-check.md), [task](../tasks/UI-4-plan-build-lanes.md),
screenshots [docs/screenshots/UI-4](../screenshots/UI-4/).

### Notes for later tasks

- Selectors: `plan-view`, `plan-lane`, `plan-eta`, `im-in` (aria-pressed),
  `lock-in`, `lock-waiting`, `send-back`, `build-lanes`, `build-board`,
  `col-queued|building|testing|ready`, `lane-card` (with `data-lane-id` and
  `data-column`), `changes-sheet`, `build-preview`, `build-tab-lanes`,
  `build-tab-preview`. The plan region is now named "Lock in the plan" (was
  "Approve the plan"); e2e suites lock in with `im-in` then `lock-in`.
- Mock: `POST /mock/parties/:id/approval` now resets the seeded tasks to todo
  and the plan to unapproved; `POST /mock/parties/:id/build-step` moves lanes.
- T-47: whichever of T-47 and UI-4 merges second keeps the same three Task
  lines (identical text).
- Follow-up: the UI-1 `LaneCard` "<owner>'s buddy" line reads oddly for
  Director lanes; a `ownerLabel` prop would fix it (UI-1 primitive).

### Handoff (Dec 18)

- **State:** PR 119 (branch claude/project-thread-7psg5o, head c6a1a4b), auto-merge squash ON. Every CI job passed (docs, lint, test shards, party-e2e, world-e2e, remix-e2e, image, worker-eval); only the final `ci` gate job was still QUEUED for a runner at 06:55. When it runs it should pass and GitHub merges the PR with no one present.
- **Merged:** PR 119 merged by itself at 06:53 UTC Dec 18; T-00h copied this handoff here from the project files.
- **Left (follow-ups, not blockers):** LaneCard says "Director's buddy" for unclaimed lanes (needs an owner-label prop on the UI-1 primitive); the preview shows the last finished build only; T-47 writes Task.progress/changes/etaMin (identical zod lines in both PRs: whichever merges second keeps one copy).
- **Gotchas:** `.gitignore` ignores any `build/` dir, so the web code lives in components/plan/. Protocol stays v3 (T-50 = v4, UI-3 = v5 pending). Plan region renamed "Lock in the plan"; e2e lock-in = testids im-in then lock-in. Mock /approval now resets seeded tasks to todo; /build-step moves lanes. realize.ts: `lock()` is the realize-question lock; the plan lock is `lockPlan()`.
