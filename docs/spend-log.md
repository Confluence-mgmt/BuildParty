# Live spend log

Every paid live run (real Anthropic models) goes here: date, suite, task,
cost, result. `ci` stays dry with mocked models and costs $0.

Mike's line: **$200 total** of Anthropic API credits for live testing.
**Stop at $180** and tell the coordinator.

| Date | Suite | Task | Cost (USD) | Result |
|---|---|---|---|---|
| 2026-12-17 | studio (batch 1: mushrooms, crate-doors, robot-swarm) | T-08b | 13.78 | sandbox never started on GitHub runners; no task accepted |
| 2026-12-17 | studio (batch 2: crate-plates) | T-08b | 4.73 | Godot exit leak report counted as an error; no task accepted |
| 2026-12-17 | studio (batch 3: robot-arena-2) | T-08b | 3.36 | worker copy hidden by bind order; no task accepted |
| 2026-12-17 | studio (batch 4: crate-doors-3, robot-swarm-3) | T-08b | 10.08 | playtests stuck on title menus; no task accepted |
| 2026-12-17 | studio (batch 5: crate-doors-4, robot-swarm-4) | T-08b | 9.32 | worker tests broke the build gate; no task accepted |
| 2026-12-17 | studio (batch 6: crate-doors-5, fox-rooftops-5, robot-swarm-5) | T-08b / T-08c | 10.92 | crate 1 of 8 tasks accepted (first ever), fox 0 of 8, robots stopped at the $0 baseline |
| 2026-12-17 | question flow (unmetered, batches 1 to 6) | T-08b | about 11 (estimate) | not metered; under $1 a run |
| 2026-12-17 | studio (batch 7: crate-doors-6, fox-rooftops-6, robot-swarm-6; runs 50167739827, 50167743382, 50167746876; $4 cap each) | T-08b | 10.82 | 0 of 15 tasks accepted; robots passed the baseline |
| 2026-12-17 | question flow (unmetered, batch 7) | T-08b | about 3 (estimate) | not metered; under $1 a run |
| 2026-12-18 | worker-eval (baseline sweep, 26 tasks, main 887c7af, run 50216997114, $15 cap) | T-54 | 10.95 | pass@1 50% (13 of 26), solved 100%; gates recall 21%; T-54b reuses this baseline |
| 2026-12-18 | world (run 50238491531, T-47 real path, 1 of 4 changes started) | T-47 | at most 2 (task cap; artifact not readable from the worker sandbox) | the first change ("make jumps higher") did not land within 15 min; no outcome line reached the job log, so worker lines and a 12-min wall limit were added |
| 2026-12-18 | world (run 50241843087, T-47 live run 2, head 787b5de) | T-47 | 0 | the worker child refused (isolation probe failed on the runner), no model call; see docs/progress/T-47.md |
| 2026-12-18 | worker-eval (branch sweep run 50217187185, cancelled after ~13 min) | T-54b | 2.50 | estimate (no metered total; cancelled to add demo traps before measuring); re-run as 50231179263 |
| 2026-12-18 | worker-eval (branch sweep run 50231179263, 8760a71) | T-54b | 14.53 | T-54b worker eyes: pass@1 0% of 26 (every task blocked at self_check_failed: the worker's check() could not find Godot in the runner; the verifier says 26/26 solved) |

**Total metered: $88.49** over 16 paid runs (from [PROGRESS.md](PROGRESS.md),
T-08b notes), plus about $16.50 unmetered or estimated. Treat cumulative spend as about
**$105** against the $200 line.

Paid studio batches are **paused** (coordinator, 23:00 UTC Dec 17): resume
only after T-54b (worker eyes) and T-54c (code-first reviewer) merge, and
run them through the T-54 eval suite's harness.

Rows come from the run's metered `cost` (the harness result JSON or the
workflow summary). Dry runs and $0 baselines are not logged.
