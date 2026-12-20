# T-96: real role models in the party runs (M)

Repo: Confluence-mgmt/BuildParty ONLY. Set BP_TASK=T-96.
Allowed protected paths: none.
Start: Dec 19 19:15 UTC (coordinator brief, after T-94 met its bar).
PR title: starts with "T-96: ".

## Why

T-94's party runs met the done bar (7 of 10) with real workers, but the
party's own roles (Director, Art Director, Producer, realize flow, call-out
wording and the buddies) ran as scripted fake models. Real players get the
real models, so the bar has not been measured on the product they use.

## Do

1. Short research first: how shipped products run role models
   (docs/research/role-models.md).
2. A flag: party-run marker `<n> live-models` (tests/world-e2e/party-run.txt)
   runs the party server with `BUILDPARTY_MODELS=live` in the live variant
   only; the `[party-run]` result records `models` and the party meter's
   spend per role. Tests first (app/web/tests/unit/party-run-marker.test.ts).
3. Measure on the platformer and arena scenarios only (the 3D kit needs a
   bigger runner, parked for Mike): 10 runs, at most $3 each. Done bar:
   7 of 10. Log each run in docs/spend-log.md and the results in
   docs/progress/T-96.md. Tell the coordinator at $260 overall; hard stop
   $290.
4. Change prompts or role code only for failures the runs show.

## Result (Dec 20, re-scoped)

The 7 of 10 bar was not met. The bar was tightened mid-task (coordinator
Dec 19 21:10: each request must measurably change what it asked for, the
pitch must be kept, each friend must move and score), so the measures are:
strict series 1 (fixes between runs) 1 of 10; clean series 2 5 of 10
(arena 4 of 5, platformer 1 of 5); platformer check of the fixes 1 of 5.
Headline on the final bar: 6 of 15 clean strict runs (40%), arena 4 of 5,
platformer 2 of 10. Every failure's cause and fix is in docs/progress/T-96.md;
three of the last four failures are fixed at $0 (redo after a plan task,
test patch floor after a restart), and one (call-out checks beyond the ask)
has a held prompt fix. The flag and the fixes merge; reaching the bar
on the platformer moves to the next task.


## What to run when credit arrives (Dec 20, paid runs stopped at ~$277)

Paid runs stop until Mike adds credit. Ranked by the number each one moves.
Costs are from the measured runs: a strict party run costs $1.8 to $3.3
($2.5 on average, about $0.36 of it role models); killed workers are not
metered, so add about 10%.

1. **Clean strict series of 10 on the latest code** (about $25-30, 4-5 hours
   of runner time). Mixed: 5 arena + 5 platformer, 10 fresh scenarios added
   to `party-runs-strict.json` first (none of the 10 used in T-96 or T-98),
   so the fixes are not tuned to them. No fixes mid-series, unless one cause
   fails 2 runs (Mike's rule). **Moves:** the headline strict pass rate on
   the code we ship. Today it is 9 of 18 clean (50%) overall, or 3 of 3
   (platformer only) since T-98 (re-runs of 3 earlier failures). Bar: 7 of
   10. The question it answers is whether T-98's friends-first change and
   the merge-on-top change hold on scenarios they were not fixed on.
2. **T-53 specialist roles, live A/B** (about $10-15; steps in
   [roles](../features/roles.md#ab-the-follow-up-that-decides-which-profiles-stay)).
   6 role-shaped eval tasks with hidden verifiers (asset, level, audio,
   network; platformer and arena), run twice through worker-eval: generic,
   then `BP_ROLES=1`. It needs a `roles` input on the worker-eval workflow
   (a protected path, so the task file must list it). **Moves:** worker
   pass@1 on role tasks, generic against profile, at about the same cost.
   Keep a profile only if it wins; T-53 is done only when the losers are
   deleted.
3. **3D open-world party runs** (about $8-10 for 3 runs, plus the runner: an
   8-core GitHub larger runner, billed per minute; prices in
   [ci](../features/ci.md#runner-cost-options-needs-mike), listed in
   docs/launch.md "Needs Mike"). On the 4-core runner open-world passed 0 of
   3, all lost to runner CPU (three software-rendered 3D clients plus the
   studio), not to the product (T-94 series 3). **Moves:** open-world from
   "unmeasured" to a real x of 3, and the open-world share of the next
   10-run series. Run 3 first; add open-world to the mixed series only if
   they pass.

Not paid, can run any time: `make gates-replay-set` (gate precision and
recall on the 64-attempt set), the dry party-run regression
(`BP_STRICT_RECORD=1`, all strict scenarios), and the unit suites.

## Out of scope

Open-world runs (runner capacity), flaky gamehost/worlds tests (next task).
