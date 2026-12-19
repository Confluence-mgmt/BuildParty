# 0092: the wrong-change eval set: verifier-labelled, worker-style, replayed through T-93

Status: accepted (T-92, orchestrator call, reversible). Follows research
change 2 (`docs/research/reliability-best-practices.md`) and builds on
[0093](0093-gates-replay.md).

## Why

Gate precision needs wrong attempts. The baseline sweep (run 50216997114)
had 1 true negative in 62 attempts, so "precision 100%" said nothing, and
relaxing a gate (research change 3, demos as evidence) could not be checked
for what it lets through.

## What we chose

- **Stored attempts per task**, in the task's own folder
  (`evals/worker/tasks/<id>/attempts/<slug>/`, hidden from workers like the
  verifier): one correct `reference` and 1 or 2 wrong attempts. Wrong
  attempts are small diffs on the base or on the reference, each tagged with
  one flaw kind: wrong-value, partial, regression, wrong-target, no-op.
- **The verifier is the label, checked every run.** `attempt.json` says what
  the attempt should be; `wrong-set` runs the hidden verifier and refuses the
  set when they disagree. A wrong attempt the verifier passes is not wrong
  (two of ours were, and were replaced).
- **Demos as a careful worker writes them.** Mechanic tasks need an input
  demo or the gates reject everything. Each attempt carries the demo the
  worker would have written for what it believed it built: usually the
  reference's (`demo_from`), its own when the worker's belief differs
  (a no-op with a weak demo, a wrong value with matching bounds). Demo
  labels never quote the verifier. A reference may add only `project.godot`
  input actions (so a demo can press Shift, Space or Z).
- **One replay, not two.** The set is written in a sweep's folder layout and
  re-gated by T-93's `worker-eval replay`; only the per-flaw scoring is ours.
  `make gates-replay-set` runs all three steps.

## Rejected

- Real worker attempts only: needs paid sweeps and still yields few wrong
  ones (workers solve 100%).
- Mutating code automatically (GameLogicBench-style mutants): cheap, but
  mostly crashes and nonsense the build gate catches, not the "looks done"
  mistakes the gates must catch.
- A second replay engine with its own gate configs: duplicate of T-93; the
  party's mutant check reaches the replay through `evalGates()` once PR 125
  lands there.
