# T-94: ten varied live party runs, idea to a live game (critical, M)

Repo: Confluence-mgmt/BuildParty ONLY. Set BP_TASK=T-94.
Allowed protected paths: none.
PR title: starts with "T-94: ".

## Problem

Mike's done bar: a real party takes an idea to a playable live game in at
least 7 of 10 runs. The live world e2e covered one scenario on one kit
(platformer), and its first version was a scripted kit copy: real workers
only made the friends' later requests.

## Do

1. Scenario-driven party runs (`app/web/tests/world-e2e/party-runs.json`):
   pitches that pick the kit (platformer, arena, open-world) and a request
   mix (tweak, new object, visual change, vague, a conflicting pair at once).
2. Live (`realBuild`): the plan's tasks for the first version go to the real
   worker path too (`BP_WORLD_REAL_BUILD`, at most $0.75 a task).
3. Generic checks: the pitches pick the kit, every build task passes its
   gates, all three friends play in the live world, each request passes its
   gates and its patch reaches every world without anyone leaving.
4. A `[party-run]` result line per run (job log) and a results table in
   docs/progress/T-94.md. At most $4 a run; stop at $160 total.

## Acceptance

- A dry run of each kit passes locally (`BP_PARTY_RUN=<n> make world-e2e`).
- A fix found on the way has its own failing-first test.
- 10 live runs recorded with result, time per change and cause of failure.

## Out of scope

- Real Director, Producer and buddy models (the chat and planner stay on
  fake models so the UI steps stay scripted): the next item.
