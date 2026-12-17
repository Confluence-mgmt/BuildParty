# 0049: Documentation is a repo rule

- Status: accepted (T-49)
- Date: 2026-12-17
- Decided by: T-49 worker, per Mike's directive ("document everything, don't
  rely on memory") and `build-process/STANDING-RULES.md`

## Context

Workers and the orchestrator kept project knowledge in chat and in project
memory. Both are lost or truncated over time. Mike wants the repo to be the
record.

## Decision

- `docs/README.md` is the index of every doc. `tests/test_docs.py` (run by
  `make test`, so by `ci`) fails when a markdown file under `docs/` is not
  linked from the index, or from a `README.md` in its own folder that the
  index links (`docs/tasks/README.md`, `docs/decisions/README.md`,
  `docs/legal/README.md`). Sub-indexes keep the main index short.
- One page per shipped area in `docs/features/`, with five sections: what it
  does, how it works, how to test it, limits, borrowed from. The test checks
  the sections.
- `docs/architecture.md` is the one-page system map; `docs/spend-log.md`
  logs every paid live run; `docs/launch.md` "Needs Mike" holds every
  Mike-only item.
- The dev reviewer (`.claude/agents/reviewer.md`) requests changes on a PR
  that changes user-visible behaviour or architecture without a docs update,
  and names the missing page.
- The in-product reviewer gate (`server/gates/agents/reviewer/`) is not
  given a docs check. It is code-blind by design (decision 0007): it never sees
  files, so it cannot tell whether a doc changed, and an unverifiable rule
  would only fail more party tasks, which already pass too rarely (T-08b).
  Party games keep their own record in `.buildparty/` (GameSoul, style bible,
  plan, scope), written by the agents, not by the worker under review.

## Consequences

- Every new task file and decision needs one line in its folder's README, or
  `ci` fails with the missing path.
- PRs that were open before this rule may fail `ci` until they add their
  index lines.
