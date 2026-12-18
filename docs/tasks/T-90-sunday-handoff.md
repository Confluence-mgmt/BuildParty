# T-90: write the Sunday resume handoff (docs only, S)

Repo: Confluence-mgmt/BuildParty ONLY. Set BP_TASK=T-90 (first numbered T-00h; renumbered so PROGRESS.md still opens with T-01).
Allowed protected paths: none.
Start: Dec 18 06:45 UTC, when all work paused for Mike's plan usage.
PR title: starts with "T-90: ".

## Why

Mike's Claude plan usage ran out on Dec 18; every thread pauses until Sunday
Dec 20, when he says "resume". He asked for every detail written down so the
build continues as if no time had passed.

## Do

- Write `docs/handoff/2026-12-18-resume.md`: roadmap per task, every open PR
  with its Sunday action, the critical path, product truth numbers, what went
  well, what went wrong with the fix for each, rules settled, Needs Mike
  verbatim, the first 10 steps on Sunday and the next-wave queue, links.
- Link it from `docs/README.md` and `docs/launch.md`.
- Copy it to the project files and publish a visual briefing page.

## Acceptance

- `make docs-check` and `make lint` pass; `tests/test_docs.py` finds the page
  in the index.
