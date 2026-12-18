# Worker eval

## What it does

Measures how often a studio worker gets a friend-style request right, before
we spend on fixing it. 26 small tasks on 5 bases (the 3 multiplayer kits plus
the two Summer templates batch 6 used) each come with a **hidden verifier**
the worker never sees. A sweep runs lead, worker and gates on every task, then
the verifier, and reports:

- **pass@1**: the gates accepted an attempt and the verifier passes on it.
- **Solved**: the last attempt passes the verifier, whatever the gates said.
- **Gates and reviewer precision / recall** against the verifier: how often
  "accepted" means really done, and how much real work they let through.
- Cost, turns, time and the failing gate with its reason, per task.

Results: [worker-eval-results.md](../worker-eval-results.md). T-54b (worker
eyes) and T-54c (code-first reviewer) must beat the baseline row there.

## How it works

- `evals/worker/tasks/<id>/`: `task.json` (base, kind mechanic, tuning, ui,
  bugfix or asset, the request, 1 to 6 acceptance lines each tagged with its
  evidence type from the T-47 contract: demo, shot, probe, test, visible),
  `verifier/check.gd`, `reference/changes.diff` (one correct solution),
  `setup.diff` for bug fixes (plants the bug). Bases: `evals/worker/bases.json`.
- A verifier is a GDScript state assertion, not GUT: `func run(v)` drives the
  real game with `tools/worker-eval/godot/eval_api.gd` (start a scene, press
  actions, wait game frames at `--fixed-fps 30`, read nodes and on-screen
  text) and calls `v.expect(label, ok, detail)`. `eval_runner.gd` prints one
  `BP_EVAL {json}` line per event. A run passes only with exactly one `done`,
  at least one expectation, none failed, exit 0, and the end's own count
  matching the expectations printed. Every event carries a per-run nonce
  (`nonce.txt`, read and deleted by the runner), so look-alike lines from
  game code fail, as do extra or mid-line tags.
- Verifier Godot runs go through the harness's ProcessSandbox
  (`server/harness/src/sandbox.ts`): own user, mount and pid namespaces with
  a fresh `/proc`, no network, writes only to the copy and the output dir,
  host env dropped. With an API key in the environment (a sweep) or
  `BP_EVAL_REQUIRE_SANDBOX=1` it refuses to run without namespaces (a sweep
  checks this before its first task spends); the
  workflow's checkout keeps no GitHub token.
- **Validation** (`make worker-eval-test`, CI job `worker-eval` in `ci`, $0):
  each verifier must fail on the base and pass on the reference, in fresh
  copies (no API keys; namespaces when the machine has them).
- **Sweep** (`make worker-eval TASKS= MODEL= EFFORT= LABEL= MAX_USD=`, or the
  manual workflow `.github/workflows/worker-eval.yml`): for each task a fresh
  base copy, `runHarness` with `keepCopies`, the real gates, then the hidden
  verifier on every kept attempt. Output in `build/worker-eval/<run>/`:
  `results.json`, `summary.md`, per attempt `harness/attempt-n/bundle/`
  (reviewer input with its images, verdict, gate report, verifier result).
  It appends a row to the results doc and one to
  [spend-log.md](../spend-log.md). It stops starting tasks at `MAX_USD`
  (default 15; anything but a number above 0 is refused). A task whose
  harness run throws is charged its full cap ($2), since its spend is unknown.
- **Re-judge** (`make reviewer-rejudge RUN=<dir>`, about $0.10 a task): runs
  only the reviewer on the stored bundles and compares its verdicts with the
  stored verifier results, so a reviewer change is measured without paying
  for workers again.
  Where an attempt also has the gates' own evidence bundle
  (`harness/attempt-n/gates/bundle.json`, written since T-54c part 2), it
  also runs the code-first verdict (T-54c) and prints its precision and
  recall next to the classic reviewer's; the spend row and
  `rejudge-*.json` carry both. Sweeps from before PR 97 have no such
  bundles.
- `tools/worker-eval/src/engine.ts` is the only file that imports the
  harness, gates and engine adapter: build checks and the playtester come
  from `server/engines` (T-34) with the studio's quick build gate (import
  and load); `src/godot.ts` and `src/run.ts` import only the sandbox.
- Decision: [0054](../decisions/0054-worker-eval.md).

## How to test it

- `make worker-eval-test`: typecheck, dry tests (real `runHarness` with fake
  lead, worker and gates; the worker's read of `check.gd` is denied by the
  guard; docs rows land inside their tables), then validates all 26 tasks
  with real Godot (about 3.5 min with 2 jobs).
- `tools/worker-eval/tests/rejudge-codefirst.test.ts` (T-54c, recorded
  judge, $0): the code-first re-judge finds gates bundles, rejects a neon
  frame without a model call, skips sweeps without gates bundles, and
  leaves unloadable bundles and judge failures out of the agreement.
- One task: `cd tools/worker-eval && node bin/worker-eval.mjs validate --tasks plat-dash`.
- Write a task: see `evals/worker/README.md`.

## Limits

- Verifiers run game code in the same Godot process. An autoload's `_init`
  runs before the runner and could read the nonce file, so a determined fake
  is still possible (same limit as the playtest gate, T-07); the worker never
  sees the verifier or the runner. Dry CI validation runs unconfined where
  the runner has no namespaces (it only runs our own reference diffs).
- Batch 6's plan files could not be downloaded (Actions artifact storage is
  blocked in the sandbox), so its tasks are reconstructed in the same style
  on the same templates.
- 26 tasks: one sweep moves pass@1 by about 4 points per task, so read
  differences under about 10 points as noise.
- The arena and open-world verifiers check simulation state, not pixels; UI
  and asset tasks check the label text and texture path.

## Borrowed from

- **SWE-bench FAIL_TO_PASS** ([paper](https://arxiv.org/abs/2310.06770)):
  every hidden test must fail before and pass after the reference fix. Kept
  as-is; our "tests" are game state assertions.
- **GameLogicBench** ([arXiv 2609.21562](https://arxiv.org/abs/2609.21562)):
  verify game logic by stepping ticks and asserting state, and check the
  check against the unchanged game. Kept tick-stepped assertions; dropped
  generated mutants (T-47 item 9 adds a mutant check to the gates).
- **GameDevBench** ([arXiv 2602.11103](https://arxiv.org/html/2602.11103v2)):
  Godot tasks with hidden verifiers, scored by pass@1. Kept the task shape;
  our tasks are friend-worded requests on our own kits.
- **GameCraft-Bench** ([site](https://tongxuluo.github.io/gamecraft-bench-website)):
  scripted input replay to judge a game change. Kept as `eval_api.gd`'s
  press/hold/tap, the same idea as our T-08c demo replayer.
- **OpenGame** ([arXiv 2604.18394](https://arxiv.org/pdf/2604.18394)):
  separate build, run and judge stages with evidence. Kept the stored
  evidence per attempt.
- **Anthropic, harness design for long-running apps**
  ([post](https://www.anthropic.com/engineering/harness-design-long-running-apps)):
  tune the evaluator by comparing its verdicts with ground truth from logs.
  Kept as reviewer precision / recall and re-judging stored bundles.
- **CodeMonkeys** ([arXiv 2501.14723](https://arxiv.org/html/2501.14723v1)):
  measure selection (which attempt to accept) apart from generation. Kept as
  the split between Solved and pass@1.
