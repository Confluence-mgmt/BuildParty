# Plan approval and build lanes (UI-4)

## What it does

- **Plan view (spec 4.6).** When the Producer's plan is up, the Stage shows
  **Lock in the plan**: 3 to 6 lane cards (owner colour edge and avatar, the
  lane's first task as its one-line goal, task count), "Should take about N
  minutes" (T-48's usage note after it, for the host only, never money), and
  the ready-check row: each friend's avatar ticks when they tap **I'm in**.
  Friends see **I'm in** (tap again to take it back). The host (and, in
  leader mode, the leader) sees **Lock it in** (56 px brand pill). In
  everyone mode it stays off, with "Waiting for Ana, Raj", until every
  connected friend is in; in leader and inspire modes it works at any time.
  **Send back with a note** goes to the Producer (the host's, or the leader's,
  note revises the plan; a friend's note goes to the host and takes their
  tick back). A new revision or next sprint starts the ready-check over.
- **Build view (spec 4.7).** After Lock it in, the Stage shows **Building**:
  Kanban columns **Queued, Building, Testing, Ready** of lane cards. Each card
  has the owner's avatar and colour, a one-line status (the harness's line,
  else "Working on: <task>"), a mini progress bar, and a ChangesChip ("3 things
  changed") that opens a plain-language list (the worker's diff summary, never
  code; in dry mode the finished task titles). Testing says "Playtest bot
  passed ✓" once the playtest gate passes. T-47's demo frames show in the
  changes sheet when a task carries them. The live preview (latest build, or
  "The game fills in here as lanes land") sits on the right at 40% on desktop
  and behind a **Preview** tab on phones. The board stays up once built, all
  lanes in Ready.

UI-9: a lane nobody claimed reads **Open lane** (a "+" seat, no colour) on
the plan with a **Claim** button (`claim-lane`), and on the build board as
"Open lane: the Director's worker builds it", instead of "Director's buddy".

UI-10: once the game is built (`session.stage` `built`) and every lane is in
Ready, the build view folds to one line, "3 of 3 lanes ready", with **Show
lanes** (`build-lanes-toggle`, `aria-expanded`) to open the full board again.
The game is the Stage by then, so a phone reaches the save points without
scrolling past three lane columns. A lane still not Ready keeps the board open.

## How it works

- Protocol (additive, version 3 kept): `Party.ready` (ids that tapped I'm in),
  client messages `ready {ready}` and `lock-plan`, and the live lane fields on
  `Task` shared with T-47: `progress {pct, line}`, `changes[]` (max 8 lines of
  140), `etaMin`. See [protocol.md](../protocol.md).
- Board (`packages/board`): `setReady` (only while a plan waits: open todo
  tasks, not approved), `readyCheck(state)` (who is in, who the lock waits for,
  the rule and who may lock), `lockPlan` (checks the rule, ticks the locker,
  runs `approvePlan`). `proposeTasks` clears `ready`; `leave` drops the
  member's tick. Error `not-ready` names who is waited for.
- Server: `ready` goes straight to the Board. `lock-plan` goes to the agents'
  `RealizeSession.lockPlan` while a plan waits (`server/agents/producer/src/realize.ts`),
  which runs the Board's `lockPlan` and then the same path as the old
  approval (plan.json with owners, the harness queue); without agents the
  room applies it to the Board. A friend's `reject-plan` takes their tick
  back. The old `approve-plan` (majority in everyone mode) still works for
  protocol 1 to 3 clients; the web client no longer sends it from the plan
  view. Limits: room limit (`server/app/src/limits.ts`).
- Web: `app/web/party/src/components/plan/` (`lanes.ts` pure lane logic:
  columns, status lines, progress, changes, ETA; `PlanView.tsx`;
  `BuildLanes.tsx`; `plan.css`), shown from `NowPanel.tsx`. Uses UI-1's
  `LaneCard`, `ChangesChip`, `ReadyCheck`, `PrimaryAction`, `Sheet`.
- Column rule per lane: anything building or failed (a gate said no) is
  Building; else anything testing is Testing; else todo is Queued (Building if
  part is done); all done is Ready. Tasks a revision retired (failed, no gate
  result) are hidden. ETA: the longest lane's `etaMin` sum when the harness
  gives estimates, else T-48's heuristic (`buildMinutes`).

- **Core loop first (T-96).** Friends play once the first 3 tasks are in
  (T-94), so a model plan's task 2 must be the core loop end to end. A draft
  with no "Core loop" in its first three tasks gets the starter plan's own
  Core loop task as task 2 (`withCoreLoop` in
  `server/agents/producer/src/producer.ts`; the last task drops at the size
  limit). Found in a live-model party run: kit, mechanic, mechanic, and the
  first version never came. The Producer prompt says the same.
  Known limit: a draft whose own core loop sits at task 4 or later keeps
  it and still gets the starter's as task 2 (two core-loop tasks; not seen
  in a live run yet).
  The Core loop task writes no plan contract (`levelTask` in
  `server/app/src/realtask.ts`, harness `noContract`): it builds the level,
  and blind contracts for it fixed positions the worker had yet to choose
  and refused every attempt in three live runs. Its playtest and reviewer
  gates stay.

## How to test it

- `make packages-test` (`packages/board/tests/ready.test.ts`: every mode,
  dropped and leaving friends, client messages), `make producer-test`
  (`tests/ready-check.test.ts`: lock per mode, send back and revision),
  `make app-test` (`tests/ready-check.test.ts` over a real room; the party run
  in `party-flow.test.ts` now locks in with the ready-check).
- `make web-test` (`tests/unit/build.test.tsx`, `now.test.tsx`).
- `make e2e`: `tests/e2e/ui4.spec.ts` on the mock (`POST
  /mock/parties/:id/build-step` moves lanes one step) with axe, 48 px taps
  and 360 px; `BP_SCREENSHOT_DIR=<dir>` writes screenshots.
- `make party-e2e`: three browsers, two friends tap I'm in, the host locks it
  in, the dry build moves every lane to Ready (a page observer records each
  lane's columns).
- Screenshots: [docs/screenshots/UI-4](../screenshots/UI-4/).

## Limits

- The UI-1 `LaneCard` says "<owner>'s buddy", so an unclaimed lane reads
  "Director's buddy".
- Status lines, changes and ETAs are only as good as what T-47 writes; in dry
  mode lanes show task titles and the heuristic ETA.
- The preview is the last finished build; it updates when the server sends a
  new play link, not per lane.
- Phones stack the four columns; the desktop shows two columns beside the
  preview, and four on wide stages without a preview.

## Borrowed from

- Ready-check then lock: Spawn's `/lock-in` then **Lock In**
  ([spawn.co](https://www.spawn.co/)) and the game-lobby ready-check pattern;
  Roblox Assistant's "plans never run automatically". Kept: one go moment;
  changed: everyone ticks first in everyone mode.
- Plan as lane cards with an ETA: Moonlake's checklist plus time
  ([Fast Company](https://www.fastcompany.com/91491025/moonlake-ai-vibecoded-video-game)),
  Lovable's Approve / send back ([plan mode](https://docs.lovable.dev/features/plan-mode)).
- Kanban of agents: Cursor's agent board ([blog](https://cursor.com/blog/agent-web));
  Changes chip: Claude Code's changes view; test evidence on the card:
  Codex ([post](https://openai.com/index/introducing-codex/)). Our own
  addition: plain-language change lines instead of a diff.
- Live preview beside the work: Rosebud's chat beside the live preview.
