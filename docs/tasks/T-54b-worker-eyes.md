# T-54b: give the worker eyes, repair instead of restart, kit cards

Repo: Confluence-mgmt/BuildParty ONLY. Set BP_TASK=T-54b. Allowed protected paths: none.
M7. Starts after T-34 (PR 75) merged: it changes the worker runtime T-34
refactored. Does not wait for T-47 (T-47 owns the party wiring, T-54b owns
the worker runtime). Measured with T-54 (PR 83). Also covers the art and
roles research items RS-0 (self-test tool) and RS-4 (failure memory).
Research: /mnt/project-files/research/worker-reliability.md, R2, R6 and R7.

Files you own:

- the worker runtime in server/harness/ (tools, prompt, attempt loop)
- kit cards in games/_kits/*/KIT-CARD.md and the 2 Summer templates
- the debug-log feeding step
- docs/features/harness.md (update)

Every run goes through `sandbox.runGodot` (T-26c, through the engine
adapter and T-26e's worker jail). Gate verdict logic stays as is (T-54c).

## Do

1. **Worker tools** (Agent SDK in-process tools, sandboxed, no network, no
   secrets): `check()` (import, whole-project load, parse errors: returns the
   error lines); `run_demo(task_id)` (replays the worker's own demo exactly as
   the playtest gate does: each expectation measured against expected, pass or
   fail, and the marked frames as images); `screenshot(t_ms, inputs?)` (one
   frame plus a `likelyBlank` pixel stat). About 12 tool calls per attempt;
   workerTurns 40 to about 60.
2. **Prompt rules.** Write the demo first; confirm it fails on the base; code
   until `check` is clean and `run_demo` passes; look at the frames. The
   harness rejects a finish without a clean check and a passing demo back to
   the worker. The worker's own run is evidence, never a pass: the gates still
   judge independently.
3. **Repair, don't restart.** A failure at the demo, playtest or reviewer gate
   continues from that attempt's copy, with structured feedback (failing
   criterion, evidence, measured against expected, frames). Up to 4 to 5
   repair rounds within the task budget instead of 3 restarts from the base.
4. **Kit cheat-sheet cards** injected into the lead and the worker: scene
   tree, player node path and group, input actions, grid cell size, spawn
   coordinates, where to add an enemy, pickup or UI element, engine traps.
   For the 3 kits and the 2 Summer templates (2d-grid-puzzle,
   2d-brario-platformer).
5. **Failure memory on disk** (RS-4): `.buildparty/attempts/<task>.json` per
   task (attempt id, hypothesis, outcome label `build_fail`, `demo_fail` or
   `review_fail` with a reason), carried into the next attempt and sprint.
6. **Debug protocol up front.** `--record-fixes` on for every run; the top
   matching docs/debug-log.md entries go to the worker before attempt 1.
7. **Measure.** `make worker-eval` (T-54) against the baseline, spend logged;
   keep the change only if pass@1 improves. Two sweeps moving pass@1 by less
   than 5 points: stop and report to the coordinator.

## Tests (dry, mocked models)

- The tools return the right shapes through the sandbox.
- A finish without a passing demo is rejected.
- Repair rounds start from the previous attempt's copy.
- Kit cards are injected.
- Debug-log matches are fed before attempt 1.
- The second attempt's prompt contains the first attempt's label.

## Borrowed-method rule

Every mechanism cites the open-source method or research it copies in
docs/features/harness.md under "Borrowed from"; mechanisms without one get a
one-line justification in the decision doc.

## Done when

- `ci` is green; the eval sweep result is in docs/worker-eval-results.md.
- docs/features/harness.md is updated; docs/progress/T-54b.md marks T-54b done.
