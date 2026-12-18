# 0054b: the worker runs and watches its own change; repair, not restart

Status: accepted (T-54b, from the worker reliability research, R2, R6 and
R7; Mike, Dec 17: "AI really changes the game" comes first, "stop
reinventing the wheel"). Reversible: every part is behind the harness
(`server/harness/`), and T-54's eval sweep decides whether it stays.

## Context

In the 11 paid live runs one task of 16 passed. The worker was blind: file
tools only, 40 turns, 3 attempts each from a fresh copy of the base, no
way to run the game. Every top published system closes the loop instead:
the agent runs the change, sees it and replays inputs in its own turn, and
code decides pass or fail where it can.

## Decision

1. Workers get three sandboxed tools, `check`, `run_demo` and `screenshot`,
   through the engine adapter (so every run goes through T-26c's launcher
   and T-26e's worker jail). 12 calls per attempt; 60 turns per worker.
2. A finish needs a clean `check` and, for a demo task, a passing
   `run_demo` on the current files. The harness keeps the ledger and enforces
   it with a Stop hook (3 refusals, then `self_check_failed`); the gates
   still judge every change on their own.
3. Up to 5 rounds per task, at most 3 from the base. Demo, playtest,
   reviewer and self-check failures are repaired from the failed copy with
   structured feedback and frames; other failures restart.
4. Kit cards in the repo (`games/_kits/<kit>/KIT-CARD.md`,
   `games/_shared/kit-cards/<template>.md`), picked by `template.json`, go to
   the lead and the workers.
5. A failure memory per task, `.buildparty/attempts/<task>.json`, written by
   the harness and shown to every later attempt and sprint; never part of
   the change.
6. The debug log's likely entries go to the worker before attempt 1, and
   real runs record verified fixes by default.

## Mechanisms without a direct published source

- **Failure memory per task with outcome labels:** no published system
  stores exactly this; it is OpenGame's living debug protocol scoped to one
  task, because the art and roles research (RS-4) found workers repeating the
  same failed approach across sprints, and a 1 KB file costs nothing.
- **At most 3 restarts inside 5 rounds:** keeps the old worst case (3 fresh
  tries) for failures a repair can't fix (a broken build from an unworkable
  approach), while repairs take the remaining rounds, as OpenGame's curve
  suggests.
- **Word-overlap ranking for the up-front debug entries:** the log's
  signatures are error regexes, which a task's text never matches; shared
  words between the task, plan and kit card and the entry are the cheapest
  relevance signal that needs no model call.

## Consequences

- A worker attempt costs a few more turns and Godot runs, and fewer attempts
  are thrown away. The eval sweep (T-54) measures pass@1 against the
  baseline; the change stays only if pass@1 improves (results in
  `docs/worker-eval-results.md`).
- T-47 (party wiring) passes an `attemptsDir` outside the live game when it
  uses `submit`, and owns the gate-side mutant check.
- Sources and what we kept: `docs/features/harness.md`, "Borrowed from".
