# 0093: gate changes are measured by a $0 replay on stored attempts

Status: accepted (T-93, orchestrator call, reversible). Follows research
change 2 (`docs/research/reliability-best-practices.md`, PR 124).

## What we chose

- **Store copies as patches, not folders.** Each attempt's game copy is
  `harness/attempt-n/bundle/copy.patch`: a git binary patch against the
  task's start game, from the game root, with build caches (`.godot`,
  `addons/gut`, the CI and eval addons, `build/`) left out. `copy.json`
  holds sha256 tree hashes of the start game and the copy. Full copies are
  12 to 45 MB a kit (arena 45 MB) times about 60 attempts; patches are a
  few KB. A patch over 25 MB is not stored and its attempt is reported
  as not replayable.
- **Rebuild, then prove it.** The replay rebuilds the start game from the
  checkout and refuses (reports "stale") when its tree hash differs from
  the sweep's, and refuses a rebuilt copy whose hash differs from the copy
  the verifier judged. No silent replays of the wrong game.
- **The exact gate input is stored** (`gate-input.json`: task, task id,
  mechanic flag, the lead's acceptance lines), so the replay asks the gates
  the same question the sweep did.
- **No model, by construction.** The replay deletes `ANTHROPIC_API_KEY`
  from its process and its workflow has no secrets. The reviewer step is
  the code-first verdict (decision 0054c) with an offline judge: code
  decides every hard fact; where a model would answer, the judge answers
  with the sweep's own reviewer verdict for that attempt (`stored`), or
  `pass` / `fail` for bounds. Attempts where the answer had to be assumed
  are counted in the summary. `--reviewer classic` replays the classic
  reviewer the same way.
- **Same build and playtest gates as the sweep.** `evalGates()` in
  `tools/worker-eval/src/engine.ts` builds the checks and the pipeline for
  both. The reviewer step differs by default: sweeps run the classic
  reviewer (the eval default until calibration), the replay runs the
  code-first verdict (research change 4), so a default replay of an
  unchanged branch can flip attempts from that switch alone.
  `REVIEWER=classic` reproduces the sweep on an unchanged branch; compare a
  gate change against that baseline, or against a code-first replay of main.
- **Scores are comparable with the sweep's.** Ungated attempts (worker
  stopped, no changes) keep their outcome; attempts that cannot be replayed
  leave both the before and now numbers. On unchanged verdicts the replay's
  numbers equal `sweepMetrics` (tested).

## Why

Every gate idea used to cost a $11 to $15 sweep to measure. Our worker
already solves 100% of the eval; the gates reject 79% of the correct
attempts. The bottleneck is gate precision and recall, which code can
measure for free once the attempts and their verifier labels are kept.

## Not chosen

- Uploading the raw `work/` folders (size, and they hold `.godot` caches).
- Reconstructing the sweep's commit inside the replay (a stale base is
  rare; run the workflow on the sweep's commit instead).
- Calling the real judge from the replay: that is `make reviewer-rejudge`.
