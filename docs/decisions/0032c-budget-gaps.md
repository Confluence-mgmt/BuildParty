# 0032c: closing the budget accounting gaps

Status: accepted (T-32c, orchestrator call, reversible).

## What we chose

- **Every model client is metered, and a test keeps it that way.**
  `server/budget/tests/gaps.test.ts` walks `server/`, `app/` and `packages/`
  for every file that imports an Anthropic SDK and fails unless the file is
  listed with a metering path the test can check: its own `SpendMeter`
  (`meter.add` after each call), `meterClient`, `recordSpend`, or the harness
  result's cost (`meteredRunner`). A second test drives the real clients with
  a fake SDK and checks the party meter, once per call.
- **T-06's question flow meters its own client.** `ClaudeModel` wraps the
  default SDK client in `meterClient` (`server/budget/src/spend.ts`, one
  price table: Haiku $0.10/$0.50, Sonnet $2/$10, Opus $4/$20 per million
  tokens; unknown models priced as Opus). A client passed in is the owner's
  to meter (the Director's and buddy's capped clients), unless
  `{ meter: true }`; this avoids counting the Director's brief twice.
- **Spend is never dropped.** `recordSpend` with no cost scope charges the
  party the caller names, agent `unscoped` ("Not attributed" on the meter),
  or else the global bucket `budgets.party("_global")`, and logs a warning
  (first five, then one per 100). `withCost` and `meteredRunner` with no
  party use the global bucket too. The publish safety check records there.
  The party server wraps every party model in `partyScoped(model, partyId,
  agent)`, so calls made outside a scope (the T-16 sprint plan, playtest
  consent) charge the party, not the global bucket.
- **Admission control uses the estimate.** A job starts only when
  spent + estimates of running jobs + its estimate is within the budget
  (estimate: the caller's `estimateUsd`, else one harness task here). A job
  that does not fit waits in line (oldest first) and the host is told what
  it needs and what is left; it starts when the host raises the budget or a
  running job's real cost comes in. Running jobs hold their estimate until
  their cost is recorded (by task id) or the run ends; an unreleased hold
  expires after 2 hours (a timer wakes the line then). The harness runner is
  metered inside `admitted`, so a task's real cost is recorded before its
  hold ends; the call-out router releases its hold when the fix ends. Free jobs (dry runs) only wait at 100%. Spend past
  the estimate is bounded by the harness's per-task turn and spend caps.
- **Resumed parked work is re-estimated.** `runParked()` prices the parked
  tasks at the party's current per-task cost and asks the host again when it
  moved more than 20% from the cost the build went ahead on
  (`REESTIMATE_CHANGE`), saying what it was; otherwise the usual big-job rule
  applies. "cancel" leaves the tasks queued, nothing runs.

## Why

The T-32b spot-check found live parties under-counting (the question flow
recorded nothing, unscoped spend vanished) and a job admitted at 99% could
overshoot by its whole cost. A meter that is wrong in the cheap direction is
worse than none, because the host trusts it.

## Guesses

- 20% re-ask threshold and the 2-hour hold expiry.
- The global bucket lives in the same store under party id `_global`; no UI
  shows it yet (an admin view is a later task).
