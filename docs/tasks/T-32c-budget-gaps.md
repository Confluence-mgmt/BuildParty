# T-32c: budget accounting gaps (follow-up to T-32b)

Repo: Confluence-mgmt/BuildParty ONLY. Set BP_TASK=T-32c. Allowed protected paths: none.
Run after T-32b merges. Small. Can run alongside T-33 if it doesn't conflict; otherwise right after.

Files you own: server/budget/, the cost hooks in server/flow/src/model.ts, and the park and resume logic in realize.ts.

## Gaps found in the PR spot-check

1. Question-flow model calls (server/flow/src/model.ts) record no spend.
2. Spend outside a cost scope is silently dropped (server/budget/src/registry.ts:124).
3. A job admitted at 99% of the budget can overshoot by its whole cost.
4. runParked() (realize.ts:552) re-runs a parked job without a new estimate.

## Fix (each needs a test)

1. Route every model call, the flow's included, through the budget recorder with the party scope. Write a test that walks every model client and fails if one bypasses the recorder.
2. Spend with no scope goes to a per-party "unscoped" bucket and logs a warning. If there's no party, it goes to a global bucket that is still counted. Never drop spend.
3. Admission control uses estimate plus spent ≤ budget. A job whose estimate exceeds the remaining budget parks and asks the host. Actual spend past the estimate is capped by the per-job turn and spend limits.
4. runParked() makes a fresh estimate against the current remaining budget, and asks again if it changed by more than 20%.

## Done when

- `ci` is green with the 4 tests. PROGRESS.md marks T-32c done.
