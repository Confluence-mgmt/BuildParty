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
- **Gate replay** (T-93, `make gates-replay RUN=<dir>` or `SWEEP=<run id>`,
  or the manual workflow `.github/workflows/gates-replay.yml`, $0): the
  acceptance test for any gate change. Since T-93 every sweep stores each
  attempt's copy as `harness/attempt-n/bundle/copy.patch` (a binary patch
  against the start game, a few KB), `copy.json` (tree hashes) and
  `gate-input.json` (the exact gate question). The replay rebuilds each
  gated attempt, proves the rebuild by hash, runs the current gates (real
  Godot build and playtest, then the code-first verdict with an offline
  judge: no model, no API key in the process or workflow), and prints gates
  precision / recall against the verifier labels before and now, the
  attempts whose verdict flipped, and with `REPEAT=n` the flaky attempts and
  pass^n. `JUDGE=stored` (default) answers the model's part with the
  sweep's own reviewer verdict, `pass` / `fail` give bounds. Sweeps run the
  classic reviewer, so the default (code-first) replay swaps that step;
  `REVIEWER=classic` reproduces the sweep on an unchanged branch (the
  baseline to compare a gate change with). Patches are made with git's
  config ignored and checked by a rebuild at sweep time. Output: `replay.json` and `summary.md`
  (also the job summary and log). Bar for a gate change: recall up,
  precision at least 95%. Sweeps from before T-93 have no copies and are
  refused. Decision: [0093](../decisions/0093-gates-replay.md).
- **Wrong-change set** (T-92, `make gates-replay-set`, $0): the replay
  above needs wrong attempts to measure precision (the baseline sweep had 1
  in 62). Every task folder has `attempts/<slug>/`: `reference` (the
  reference solution plus the input demo a careful worker would write, and
  for Shift, Space or Z mechanics an input action in `project.godot` so the
  demo can press the key) and 1 or 2 wrong attempts that look done but fail
  the hidden verifier, each tagged with its flaw: `wrong-value` (the right
  knob, the wrong amount), `partial` (half the job), `regression` (the ask
  done, a neighbour broken), `wrong-target` (a plausible wrong place),
  `no-op` (nothing that matters, with a demo that passes anyway). Files:
  `attempt.json` (`expect`, `reference`, `flaw`, `note`, optional
  `demo_from`), optional `changes.diff` (applied after the reference when
  `reference` is true) and `demo.json`. `worker-eval wrong-set` prepares
  every attempt, labels it with the verifier (a label the verifier
  disagrees with fails the run: fix the set first) and writes the set as a
  sweep folder in T-93's layout; `make gates-replay` re-gates it;
  `worker-eval wrong-set-score` joins the verdicts with the labels:
  precision, recall, pass^k with `REPEAT`, correct attempts rejected by
  gate, wrong attempts let through, catches per flaw (`set-summary.md`;
  the replay's own summary has a meaningless "before": the set was never
  gated).
  Rules for the set: [0092](../decisions/0092-wrong-change-set.md).
- **Real reviewers on the set** (T-95, `make worker-eval TASKS=wrong-set
  MAX_USD=5` in the worker-eval workflow, paid): exports the set, replays it
  with `--record` (each run keeps `reviewer/reviewer-input.json`, the exact
  reviewer input, images copied beside it), then `worker-eval set-judge`
  asks the classic and the code-first reviewer on every code-accepted
  attempt (spread order, 4 jobs, dollar cap; unjudged attempts are left
  out; a judge error counts against one reviewer only). Output
  `set-judge.json` / `.md`, `SETJUDGE` log rows, a spend row. Result, run
  50447009851 ($5.17, 40 of 64 judged by each before the cap; contracts
  off): classic precision 80% recall 27%, code-first precision 100% recall
  40%. Both catch every wrong-value and partial change but reject most
  correct ones: the reviewers are not the fix.
- **Contracts** (T-95): `evals/worker/tasks/<id>/contract.json` (plan
  contract, decision [0095](../decisions/0095-plan-contracts.md)) is passed
  to the gates as `GateInput.contract` by `wrong-set` (`--no-contracts` to
  leave it out). `worker-eval contract-check [--tasks ...]` proves each
  contract fails on the base game and passes on the reference (real Godot;
  a base crash is allowed only when a scenario presses an action the base
  lacks). `wrong-set-score --bar` (`make gates-replay-set BAR=1`) exits 1
  unless recall is 100% and precision is at least 95%. Set replay with
  contracts (local, real Godot, Dec 19, one run each): **precision 100%,
  recall 100%**, 38 of 38 wrong caught at playtest, 0 correct rejected
  (without contracts: 41% / 100%, 0 of 38).
- **Blind contracts** (T-95, `make worker-eval TASKS=blind-contracts
  MAX_USD=5` in the worker-eval workflow, paid): `worker-eval
  contract-write` has the lead model (`ClaudeContractWriter`,
  `server/harness/src/contractwriter.ts`, prompt
  `server/harness/agents/contract-writer/AGENT.md`) write each task's
  contract from the request, the acceptance lines and the kit card alone.
  It may read only the unchanged game and run a `measure` tool (a scenario
  replayed on the unchanged game, at most 8 runs) to read real numbers; it
  never sees the reference, the attempts, their flaw notes or the
  hand-written contract. Then `wrong-set --contracts-dir` exports the set
  with those contracts only (a task with none is gated without one), and
  the $0 replay scores it. Dollar cap as set-judge (tasks started only
  while spent plus in-flight fit), tasks interleaved by kit, one
  `BLINDCONTRACT` log line per task.
  Result (Dec 19, 26 of 26 written, about $0.14 each): the blind run (v1
  prompt, run 50461173602) gives precision 96%, recall 85%. A v2 prompt
  tuned on v1's misses on this same set gives 100% / 92% (run
  50465433579): optimistic until measured on held-out tasks. Details:
  [T-95 progress](../progress/T-95.md).
- **Held-out wrong attempts** (T-95, `attempts/held-*`, 2 per task, 52 in
  all): written after the v2 prompt and its contracts, so no contract
  prompt or hand contract has seen them. Left out of every default export;
  `worker-eval wrong-set --attempts reference,held-` (`make gates-replay-set
  ATTEMPTS=reference,held-`) exports only those plus the references (slug
  prefixes); `CONTRACTS_DIR=evals/worker/blind-contracts/v2` replays them
  with the stored blind v2 contracts.
  Result (Dec 19, $0): v2 blind contracts precision 96%, recall 92% (51
  of 52 caught); the hand-written contracts 79% / 100% (overfit to T-92's
  flaws).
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
- `tools/worker-eval/tests/replay.test.ts` (T-93, $0): a patch rebuilds the
  exact tree (edits, binary adds, deletes; caches left out), a changed start
  game is reported stale, the sweep records the gate input, the replay
  removes the API key and re-gates the rebuilt copy, and its numbers equal
  `sweepMetrics` on unchanged verdicts. `tests/test_gates_replay.py`: the
  workflow is manual, has no secrets and a read-only token.
- A real replay on a hand-made sweep (no GUT needed: the brario tasks):
  build `build/worker-eval/<dir>` with copies via `saveCopies`, then
  `node bin/worker-eval.mjs replay --run <dir> --repeat 2` (about 4 s an
  attempt run on 4 cores).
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

- Gate replay: the start game comes from the current checkout; if a kit,
  eval file or task setup changed since the sweep, its attempts are
  reported stale (run the replay workflow on the sweep's commit). Godot runs
  are not bit-identical, so read single flips with `REPEAT=2`. The model's
  part of the verdict is the sweep's stored answer, so a replay measures
  code gates exactly and the reviewer only as it was.
- Wrong-change set: the attempts and their demos are ours, written as a
  careful worker would, not real worker output, so the set measures the
  gates on plausible mistakes, not how often workers make them. The
  reviewer step is answered by the offline judge (no stored verdict), so
  what only a model could catch shows up as a false accept. Grid tasks
  whose start level lacks the thing to show (enemy, plate) can only carry
  a weak demo. Arena demos depend on the swarm and are flaky run to run:
  read them with `REPEAT=2`. A kit or template change can break a stored
  diff: `wrong-set` reports it as an error.

- Contracts: the 26 eval contracts were written by a session that had read
  the set's flaw notes, so 100% is an upper bound; contracts written by the
  lead from the request alone are the real test (T-95 follow-up). The live
  party path passes no contract yet.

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
- **Anthropic, demystifying evals for AI agents**
  ([post](https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents)):
  keep transcripts and outcomes so graders can be re-run and checked against
  them. Kept as the stored attempt copies and the $0 gate replay (T-93).
