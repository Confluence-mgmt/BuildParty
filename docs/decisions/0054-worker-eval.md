# 0054: measure workers with hidden verifiers before fixing them

Status: accepted (T-54, Dec 17 2026)

## Context

Live studio runs accepted 1 task in 11 runs and batch 7 was 0 of 15. We
could not tell if the worker, the gates or the reviewer was at fault, and
every guess cost a live batch. Research (worker reliability, R1) ranked a
cheap eval suite with hidden checks first.

## Decision

- 26 tasks under `evals/worker/tasks/` on 5 bases, each with a hidden
  verifier that must **fail on the base and pass on a reference diff**
  (SWE-bench FAIL_TO_PASS). `ci` checks both, dry.
- Verifiers are **custom GDScript state assertions**
  (`tools/worker-eval/godot/`), not GUT. Why (no outside source): GUT can't
  be downloaded in the worker sandbox (GitHub archive 403), so GUT checks
  could only run in CI and nobody could debug a verifier locally; a 200-line
  runner runs anywhere the pinned Godot runs.
- References and bug setups are **diffs** applied to fresh copies, not full
  game copies: the repo stays small and the diff is the readable answer.
- pass@1 counts only an attempt the gates accepted **and** the verifier
  passes. "Solved" (any attempt the verifier passes) is reported apart, so a
  bad reviewer shows up as the gap between the two.
- Every attempt stores an **evidence bundle** (reviewer input with images,
  verdict, gate report, verifier result) so a reviewer change is re-judged
  for about $0.10 a task without rerunning workers.
- `tools/worker-eval/src/engine.ts` is the only file importing the harness,
  gates and engine adapter; the build gate and playtester come from
  `server/engines` (T-34), with the studio's quick build gate.
- Verifier runs use the harness ProcessSandbox and refuse to run
  unconfined during a sweep (an API key is in the parent's environment);
  every runner event carries a per-run nonce.
- The sweep stops starting tasks at `MAX_USD` (default $15) and logs its
  cost in `docs/spend-log.md`.

## Consequences

- T-54b and T-54c report against the baseline row in
  `docs/worker-eval-results.md`; live studio batches resume only after they
  beat it.
- In-process verifiers can still be faked by determined game code (an
  autoload can read the nonce first; same limit as the playtest gate); the
  worker never sees `check.gd` or the runner (guard confines it to its copy).
- Batch 6's plans were not downloadable, so those tasks are reconstructed.
