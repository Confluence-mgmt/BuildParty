# T-98: friends' changes first, and call-out checks of the plain ask (S)

Repo: Confluence-mgmt/BuildParty ONLY. Set BP_TASK=T-98.
Allowed protected paths: none.
Start: Dec 20 10:00 UTC, after T-96 (PR 135). Coordinator go-ahead Dec 20 09:46.
PR title: starts with "T-98: ".

## Problem

Two causes from T-96's live party runs (docs/progress/T-96.md):

1. Clean series 2 run 2: a plan task (an arena upgrade screen) started 8 s
   before a friend's "add a shield pickup"; both shared the 4-core runner and
   both hit the 12-minute worker wall together. The plan already yields before
   starting a new task, not while one is running.
2. Platformer check run 2: the call-out model wrote a check the friend never
   asked for ("a wall-jump carries the hero visibly higher up a chimney"), and
   the reviewer refused a correct "make jumps much higher" three times.

## Do

1. Friends first: while a friend's change (a `t-` task) runs, pause the
   party's running plan-task workers (SIGSTOP on the worker child and every
   process under it) and stop their wall clock; resume when no friend's change
   runs. Tests first: server/app/tests/friends-first.test.ts.
2. Call-out check prompt: check the plainest case of the ask; never name a
   place, move or mechanic the friend did not mention.
3. Measure with three live strict re-runs (s5, s7, s9) on that head, at most
   $3 each; paid stop $285 overall. Then stop paid runs until Mike adds credit.

## Out of scope

The reviewer's own prompt (it judges the checks it is given); 3D runs.
