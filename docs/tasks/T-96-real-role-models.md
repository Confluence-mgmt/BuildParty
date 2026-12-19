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

## Out of scope

Open-world runs (runner capacity), flaky gamehost/worlds tests (next task).
