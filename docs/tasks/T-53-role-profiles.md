# T-53: specialist role profiles, kept only if they win an A/B (M)

Repo: Confluence-mgmt/BuildParty ONLY. Set BP_TASK=T-53.
Allowed protected paths: none.
Start: Dec 19 22:13 UTC (coordinator brief, m7 wave; deps T-34, T-54b via
PR 125 and T-47 merged).
PR title: starts with "T-53: ".

Research: `/mnt/project-files/research/art-and-roles.md` RS-1 and RS-2.
Finding: checking work beats adding roles, so profiles must earn their place.

## Files owned

- `server/harness/agents/<role>/` profiles
- the lead's role-assignment step (`server/harness/src/roles.ts`, the lead
  and worker in `server/harness/src/claude.ts`)
- `docs/features/roles.md`

## Do

1. Profiles (AGENT.md plus skills, a tool list, a checklist, the required
   evidence, and 3 dry example tasks) for Asset Scout (T-52 asset tools,
   library assets, credits), Level Designer (layout, encounters, pacing,
   demo-checked reachability), Audio Designer (library SFX and music, mix,
   loops) and Network Programmer (Net, authority, sync). Fold Game Designer
   into the lead's prompt. Other roles unchanged.
2. The lead's plan assigns a role per task. Loading a role loads its profile
   and tools.
3. Live A/B (RS-2, about $10 to $15): 6 fixed tasks across 2 kits, generic
   worker against profile worker. Record acceptance, cost and minutes in
   docs/worker-eval-results.md and docs/spend-log.md. Keep a profile only if
   it beats generic on acceptance at a similar cost; remove the losers.

Coordinator scope for this PR (Dec 19 22:13): build and unit-test dry ($0).
The live A/B must not run yet (T-96 holds the CI runners and the budget
line); leave it as a documented follow-up. Do not dispatch harness-live,
worker-eval or gates-replay workflows.

## Tests (dry)

- A plan with a level task loads the level-designer profile and its tools.
- An asset task gets the asset tools.
- A plan with no role falls back to generic.

## Done when

- `ci` is green; docs/features/roles.md written; docs/progress/T-53.md says
  what is done and what the A/B follow-up needs.
- Full done (after the follow-up): the A/B result is recorded and only
  winning profiles are kept.
