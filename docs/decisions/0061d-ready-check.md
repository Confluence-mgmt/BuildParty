# 0061d: the plan ready-check (I'm in, Lock it in)

Status: accepted (UI-4, hybrid UI spec v1 rows 6 and 7).
Reversible: additive protocol fields and messages, a new client screen.

## What we chose

- **"I'm in" is readiness, not a vote.** A new `ready` message ticks a member
  on `Party.ready`; it never approves the plan by itself. The plan locks only
  when the host (or, in leader mode, the leader) taps **Lock it in**
  (`lock-plan`). One clear go moment that everyone saw coming.
- **The rule per mode lives in `packages/board` (`readyCheck`, `lockPlan`).**
  everyone mode: the host locks once every *connected* member is in (the
  host's own tap counts; a dropped friend does not block the party, and a
  friend who left is no longer counted). leader mode: the leader or the host,
  any time. inspire mode: the host, any time.
- **Lock it in reuses the existing approval path.** `RealizeSession.lockPlan`
  runs the Board's `lockPlan` (which runs `approvePlan`) and then the same
  steps as before: plan.json with owners, the harness queue. T-47's wiring is
  untouched.
- **Send back stays T-14's `reject-plan`.** The host's (or leader's) note
  revises; a friend's goes to the host and takes their tick back. Every new
  plan (`proposeTasks`: revision or next sprint) clears the ticks.
- **The old `approve-plan` majority path stays** for protocol 1 to 3 clients
  and existing server tests; the web client no longer sends it from the plan
  view. No protocol version bump: everything is optional and additive, and
  two open PRs (T-50, UI-3) already claim versions 4 and 5.
- **Live lane state on `Task`**, agreed with T-47: `progress`, `changes`,
  `etaMin`, all optional; UI-4 renders them, T-47 writes them.

## Why

Everyone mode used to approve at a majority, so a plan could start while a
friend was still reading it. The spec asks for a ready-check (Spawn, game
lobbies) and one lock; keeping the rule in the pure Board package lets the
server, the mock and tests share it.
