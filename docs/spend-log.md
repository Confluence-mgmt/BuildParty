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
| 2026-12-17 | studio (batch 7, started about 22:00 UTC, cap about $15) | T-08b | pending | add the metered cost when the run reports |

**Total metered: $52.19** over 11 paid runs (from [PROGRESS.md](PROGRESS.md),
T-08b notes), plus about $11 unmetered. Treat cumulative spend as about
**$63** against the $200 line until batch 7 reports.

Rows come from the run's metered `cost` (the harness result JSON or the
workflow summary). Dry runs and $0 baselines are not logged.
