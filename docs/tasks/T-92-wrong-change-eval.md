# T-92: a wrong-change eval set and a $0 gates replay (M)

Repo: Confluence-mgmt/BuildParty ONLY. Set BP_TASK=T-92.
Allowed protected paths: none.
Start: Dec 19 03:05 UTC (coordinator brief, after T-91's research).
PR title: starts with "T-92: ".

## Why

The worker eval (T-54) holds almost only correct attempts (1 true negative in
62 in the baseline), so it cannot say whether a gate that lets more work
through also lets wrong work through. T-91's research (item 2) makes a $0
replay against verifier labels the acceptance test for every gate change:
recall up, precision at least 95%.

## Do

- For every eval task, store a correct attempt (the reference, plus the input
  demo a careful worker would write) and 1 or 2 plausible wrong ones that
  look done and fail the hidden verifier: wrong value, partial change,
  regression on a neighbouring behaviour, wrong target, no-op with a
  passing-looking demo. Stored as replayable attempts under
  `evals/worker/tasks/<id>/attempts/<slug>/`.
- Score them with the gates at $0: export the set as a sweep folder that
  T-93's replay (PR 126, `worker-eval replay`, `make gates-replay`) re-gates,
  then score precision and recall against the verifier, per gate and per
  flaw kind (coordinator, Dec 19 03:44: reuse T-93's replay and its on-demand
  workflow, no second one).
- `make gates-replay-set`. No `.github` edit: the `gates-replay` workflow
  from T-93 runs it once it gets a set mode (follow-up in the progress note).
- Do NOT touch server/harness or server/gates logic, or PR 125's branch.
  No API spend.

## Acceptance

- Unit tests: every task has a reference attempt and 1 or 2 wrong ones,
  mechanic tasks carry valid demos, at least 30 wrong attempts covering every
  flaw kind; the scoring (precision, recall, losses by gate, flaky runs,
  label mismatches) on fixed rows; the replay loop with a fake verifier and
  fake gates.
- `make gates-replay-set` runs the whole set locally with no label mismatch
  (the verifier agrees with every stored label) and prints the scores.
- Docs: feature page section, progress note, decision for the acceptance rule.
