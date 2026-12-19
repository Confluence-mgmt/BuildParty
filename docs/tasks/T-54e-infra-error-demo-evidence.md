# T-54e: real workers pass their self-check: infra_error, shared engine config, demos as evidence (critical, M)

Repo: Confluence-mgmt/BuildParty ONLY. Set BP_TASK=T-54e (also covers the T-47 probe fix).
Allowed protected paths: none.
Start: Dec 19 resume. Carries PR 93 (T-54b) to merge, then one sweep.
PR title: starts with "T-54e: ".

## Problem

Product truth: 0 live idea-to-play changes landed. Three measured causes:

1. T-54b branch sweep (run 50231179263): pass@1 0/26 while the hidden
   verifier solved 26/26. Every attempt stopped at `self_check_failed`: the
   worker's tools got a bare `engineFor(gameDir)` with no Godot binary in the
   eval runner ("no Godot binary"; check() failed with no error line).
2. T-47 live run 2 (run 50241843087): the worker child refused ("unprivileged
   user namespaces are not available") although the party server's own probe
   passed on the same runner; the probe threw away why.
3. T-54 baseline (run 50216997114): 13 of 26 failed, all false rejections
   (verifier 26/26). 8 were the worker's own demo checks failing on a correct
   change (flag vs number, node not spawned yet at 0 ms, totals), 2 the
   player-finder bug (T-54d, merged), 3 the reviewer.

## Do

1. `infra_error`: a tool check that fails with no error line, or a tool that
   throws, never blocks a worker's finish; logged as `infra_error`; the gates
   judge. `worker-eval run` does a $0 preflight (check + replay on an
   untouched base) and exits 70 before any spend if the tools can't run.
2. The worker tools use the same Godot binary and isolation setting as the
   gates' checks (`toolEngine`).
3. The userns probe returns its own error text (shown in the refusal) and
   retries once. jail.sh remounts ignore the host fstab (the cause it found).
4. Demo replayer: flags compare as 1/0; a point check whose node is not there
   yet retries for 1 s; range checks skip frames without the node.
5. Demos as evidence (`demoEvidence`, on in the eval and the party's real
   workers): a worker demo that ran cleanly but failed its expectations, or
   that fails the mutant check, no longer rejects; the reviewer judges, told
   it is not proof. Errors or a crash during the demo still reject.

## Tests

- `server/sandbox/tests/probe.test.ts`, `server/harness/tests/selfcheck.test.ts`
  (infra cases), `tools/worker-eval/tests/tools-engine.test.ts`,
  `server/gates/tests/godot/demo-lenient.test.ts` (real Godot),
  `server/gates/tests/mutant.test.ts` and `verdict.test.ts` (demo evidence).

## Measure (after merge or on the branch)

One worker-eval sweep (~$15): target pass@1 >= 75%; report gates
precision/recall. Then harness-live `world` (≤ $10): ≥ 2 of 4 changes land.

## Out of scope

Gate replay on stored attempts: sweeps keep no game copies in the artifact
(`!build/worker-eval/run/*/work/`), so a $0 re-gate needs the workflow to
keep them (a `.github/` change: a later task).
