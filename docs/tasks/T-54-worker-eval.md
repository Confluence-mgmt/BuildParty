# T-54: worker eval suite (measure before spending)

Repo: Confluence-mgmt/BuildParty ONLY. Set BP_TASK=T-54.
Allowed protected paths: .github/workflows/

Start NOW, in parallel with T-47 and T-34. Build the suite, verifiers and runner now. Run the baseline sweep only after T-34 merges, so it measures the refactored harness. Don't edit server/harness or server/engines (T-34 owns them while it runs); evidence collection is a read-only hook added after T-34.
Research: /mnt/project-files/research/worker-reliability.md, section R1.

Files you own:

- evals/worker/ (new)
- tools/worker-eval/ (new)
- a manual worker-eval workflow
- docs/features/worker-eval.md

Leave the harness and gate internals alone, apart from a read-only hook to collect evidence bundles.

## Do

1. **Task set.** 20 to 30 tasks on the 3 multiplayer kits plus the 2 Summer templates batch 6 used (2d-grid-puzzle, 2d-brario-platformer). Start from the T-08c fixtures (double jump, coin, critter stomp) and the 16 batch-6 tasks. Mix them: mechanics, tuning, UI, a bug fix, an asset swap. Each task has:
   - the friend-style request text;
   - the acceptance criteria with evidence types (T-47's contract);
   - a **hidden verifier** the worker never sees: a GUT test or a state-assertion script.
2. **Verifier validation.** Each verifier must pass on a reference solution (committed in evals/worker/<task>/reference/) and fail on the base game. CI checks both, dry, with no model calls.
3. **Runner.** `make worker-eval [TASKS=...] [MODEL=...] [EFFORT=...]` runs as a manual workflow only. It runs lead, then worker, then gates, then the hidden verifier, and writes the following to build/worker-eval/<run>/:
   - pass@1 per task and overall;
   - **reviewer agreement**: precision and recall of our gates and reviewer against the hidden verifiers;
   - cost, turns and time per task;
   - the failing gate and reason.
   Write a summary row into docs/worker-eval-results.md, and a spend row into docs/spend-log.md.
4. **Evidence bundles.** Keep each run's evidence (demo results, frames, logs, diff summary). Add `make reviewer-rejudge RUN=...`, which re-judges the stored bundles with the current reviewer prompt for about $0.10 per task, with no worker re-run.
5. **Spend.** One sweep is about $10. This task runs ONE baseline sweep on the current harness, after it merges and within the $200 line. It records the baseline numbers that T-54b and T-54c must beat.

## Borrowed-method rule (Mike, Dec 17: "stop reinventing the wheel")

Every mechanism in this task must cite the proven open-source method or published research it copies, in docs/features/<area>.md under "Borrowed from". Give the source, the link, and what we kept or changed. Sources: Summer Engine (MIT repo, skills and Board), OpenGame (Debug Skill, repair rounds, hook ablation), Genex (Loop, judge, sandbox), GameDevBench, GameCraft-Bench, GameLogicBench, PlayProof, Anthropic's harness posts, CodeMonkeys (see /mnt/project-files/research/worker-reliability.md and art-and-roles.md). Mechanisms with no cited source need a one-line justification in the decision doc. The reviewer fails the PR if a mechanism has neither.

## Done when

- `ci` is green, with verifier validation (reference passes, base fails) for every task.
- The baseline sweep has run, and its pass@1 and reviewer precision and recall are recorded in docs/worker-eval-results.md.
- docs/features/worker-eval.md is written. PROGRESS.md marks T-54 done.
