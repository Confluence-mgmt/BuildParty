# T-95: make the gates catch wrong changes (M)

Repo: Confluence-mgmt/BuildParty ONLY. Set BP_TASK=T-95.
Allowed protected paths: none.
Start: Dec 19 04:58 UTC (coordinator brief, after T-92's result).
PR title: starts with "T-95: ".

## Why

T-92's wrong-change set (64 verifier-labelled attempts: 26 correct, 38
wrong) showed that today's code gates (T-54e: build, playtest, mutant check,
demos as evidence, code-first hard facts) accept every correct change and
catch none of the 38 wrong ones: precision 41% with the reviewer's answer
stubbed to "pass". The AI reviewer is the only defence, and nobody has
measured it on wrong changes.

## Do

1. Measure the REAL reviewers (classic and code-first, T-54c) on the set,
   at most $5: `make worker-eval TASKS=wrong-set MAX_USD=5` from the
   worker-eval workflow on this branch (the replay records what the reviewer
   step is given; `worker-eval set-judge` asks both real reviewers with a
   dollar cap). Record precision and recall per reviewer and catches per flaw.
2. Tighten the code gates with checks derived from the task contract (what
   the plan promised), research items 4, 5 and 7
   (docs/research/reliability-best-practices.md). Explain why the existing
   no-input / base mutant check misses these 38.
3. Make the acceptance rule executable: `wrong-set-score --bar` fails unless
   recall is 100% and precision at least 95%; a test pins the rule.

4. Blind test (coordinator, Dec 19 06:00): the lead model writes the 26
   contracts from the request alone (no flaw notes, no reference), at most
   $5; replay the set with them at $0 and report precision and recall. If
   precision >= 95% and recall >= 90%, wire plan-time contracts into the
   party path behind a flag as a separate PR, without disturbing T-94's
   live runs; otherwise report where they miss and stop.

5. Party path behind a flag (coordinator, Dec 19 09:59, overriding the
   stop in step 4): wire plan-time contracts (v2 prompt) into the real
   party path behind `BP_CONTRACTS=1`, OFF by default, so T-94's series 2
   is unchanged. Default-on only once a blind score on held-out wrong
   variants the v2 prompt never saw meets precision >= 95% and recall
   >= 90%.

6. Held-out test (coordinator, Dec 19 09:59 and 11:18): 2 new wrong
   attempts per task that v2 never saw (`attempts/held-*`), score v2's
   contracts on only those plus the references ($0); if >= 95% / >= 90%,
   contracts on by default (`BP_CONTRACTS=0` opts out).

Steps 1 to 4: do not touch the live party run path. Never touch anything
T-94 runs on (read docs/progress/T-94.md only). No paid sweep. No `.github` edit.

## Acceptance

- Step 5 (dry): with the flag unset the party deps are unchanged; with it
  set the lead writes the contract after the plan and before the first
  worker, on the unchanged game (also through the merge queue's copy),
  from the player's words; every attempt's gates get it; a writer failure
  or throw means no contract; its spend counts against the task.
- Step 6: every task has 2 `held-*` wrong attempts the verifier labels
  wrong (unit test on the set rules); `wrong-set --attempts reference,held-`
  exports only those; v2's score on them recorded in docs/progress/T-95.md;
  contracts on by default with a test, `BP_CONTRACTS=0` off, the flag
  reaching the worker child.

- Unit tests: set-judge (fake reviewers: both asked on every code-accepted
  attempt, the cap stops asking and unjudged attempts are left out, a judge
  error affects one reviewer), the replay's recorded reviewer input, the bar.
- One paid set-judge run (<= $5) logged in docs/spend-log.md with its
  numbers in docs/progress/T-95.md and docs/features/worker-eval.md.
- Every gate change in this task: set replay recall 100%, precision >= 95%,
  or it stays off by default and the progress note says so.
