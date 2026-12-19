# T-93: $0 gate replay on stored eval attempts (S to M)

Repo: Confluence-mgmt/BuildParty ONLY. Set BP_TASK=T-93.
Allowed protected paths: .github/workflows/
Start: Dec 19 03:05 UTC. PR title: starts with "T-93: ".

## Why

Research change 2 (docs/research/reliability-best-practices.md, PR 124): every
gate change must be accepted or killed by a $0 replay against the hidden
verifiers before any paid sweep. Today a sweep's artifact leaves out the
per-attempt game copies (`*/work/`), so re-scoring a gate change costs a new
$15 sweep.

## Do

- Sweep: store each attempt's game copy as a compact binary patch against the
  task's start game (plus tree hashes to prove the rebuild), and the exact gate
  input, inside the uploaded artifact.
- `worker-eval replay` / `make gates-replay`: rebuild every gated attempt, run
  the current gates (build, playtest, code-first verdict) with no model calls,
  print precision / recall against the verifier labels, before vs now, flips,
  and flaky attempts over repeated runs.
- `.github/workflows/gates-replay.yml`: workflow_dispatch, no secrets.
- No gate logic changes. No API spend.

## Acceptance

- A rebuilt attempt has the same tree as the copy the verifier judged.
- The replay never makes a model call (no API key in its process or workflow).
- Replay metrics match `sweepMetrics` on the same verdicts; ungated attempts
  keep their original outcome.
- `make worker-eval-test` and `make check` pass.
