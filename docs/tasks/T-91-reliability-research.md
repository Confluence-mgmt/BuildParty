# T-91: research how AI game agents get reliable results (docs only, S)

Repo: Confluence-mgmt/BuildParty ONLY. Set BP_TASK=T-91.
Allowed protected paths: none.
Start: Dec 19 01:47 UTC, on resume after the Dec 18 pause.
PR title: starts with "T-91: ".

## Why

Product truth on resume: 0 of 15 live idea-to-play tasks accepted, eval
pass@1 50% while the verifier solves 100%, gates recall 21%. Mike (Dec 19):
results only, effort is worth zero; research what smarter people already
solved before building more.

## Do

- Web research: teams shipping AI game agents (Summer, Rosebud, Astrocade)
  and published agent-eval / verifier research (graders, agent-written
  tests, playtest gates, VLM judges, infra noise, repair vs resample).
- Compare with what the repo does (server/harness, server/gates,
  tools/worker-eval, docs/progress).
- Write `docs/research/reliability-best-practices.md`: at most 8 ranked
  changes, each with an evidence link, expected effect on pass@1 or live
  success, and effort. No feature ideas.

## Acceptance

- `make docs-check` and `make lint` pass; `tests/test_docs.py` finds the page
  in the index.
