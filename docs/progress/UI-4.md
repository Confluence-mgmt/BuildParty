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
