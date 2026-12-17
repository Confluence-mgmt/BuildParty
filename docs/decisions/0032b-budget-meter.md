# 0032b: budget meter and session edge cases

Status: accepted (T-32b, orchestrator call, reversible).

## What we chose

- **Costs are recorded where money is spent, tagged by scope.** Every
  `SpendMeter.add` (buddy, Director, Producer, Art Director) and every
  harness result (`meteredRunner`) calls `recordSpend`, which reads the
  current scope from an `AsyncLocalStorage` (`withCost({partyId, agent,
  memberId?, laneId?, taskId?})`). Nothing passes cost objects around, so
  agents stay unaware of the meter. A harness task's cost is recorded once
  (the innermost wrapper wins).
- **One `PartyBudget` per party, in `server/budget/`.** Costs live in the
  party SQLite (`budget_costs`, `budget_limits`); a restart keeps them. The
  budget is the host's raise if any, else the party's `budgetUsd`. Levels:
  `ok`, `warn` at 80% (host told once per budget), `full` at 100% (new jobs
  wait in `admit()` until the host raises; host and friends told once).
  Nothing spent means `ok`, even with a $0 budget (dry parties never block).
- **Estimates before big jobs.** A build is "big" at $2 or more, or 4 or
  more tasks with a non-zero task price; the Producer asks the host in chat
  (and on the meter) and waits for a yes. "Not now" holds it, "cancel" drops
  it (the build stops). A task's price
  is the party's own average once 2 tasks are recorded, else $1 live and $0
  for fake or no models.
- **HTTP, not protocol.** The meter is `GET/POST /parties/:id/budget` (host
  token), polled every 4 s by the host's Party tab. The protocol is
  unchanged; the Board gets one "Budget" status line.
- **Friend leaves.** Their lanes go to the Director and are paused: the
  task in flight finishes, the rest are parked (never dropped). The host is
  asked in chat: "reassign", "give L to <name>" or "keep". Claiming a paused
  lane from the Board resumes it.
- **Solo player.** In a party of one the Director adds 2 counter-pitches
  ("the other side", "against the clock") and runs a normal vote.
- **Scope creep.** The Producer's `scopeFlag` (T-06 rules) runs on chat
  after ideate; the friend picks a smaller version now or a later sprint,
  recorded in `.buildparty/scope.json`.
- **Mobile.** On phones the tab bar is at the bottom, the chat box sits
  above it, every tap target is 44 px, the call-out sheet keeps Send in
  thumb reach.

## Why

Keeps agent code and the room code (owned by other tasks) unchanged apart
from one route line, and works the same for live and dry parties.

## Revisit

- The $1 live task price and the $2 / 4-task "big job" line are guesses.
- A raise is not written back to `party.budgetUsd` (protocol field); the
  meter's own limit wins.
