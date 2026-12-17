# T-32b: session edge cases + cost visibility

Repo: Confluence-mgmt/BuildParty ONLY. Set BP_TASK=T-32b. Allowed protected paths: none.
Runs in parallel with T-32a, T-26 and T-30.

Files you own:

- server/agents/ (buddy, director, producer: edge-case behaviour)
- server/budget/ (new: cost store, meter, thresholds). Register its routes with one line in server/app; touch nothing else there.
- app/web components: budget meter, catch-up, mobile layout

Files to stay out of:

- server/auth/
- server/gamehost/
- games/_shared/net/
- server/app middleware
- call-out screenshot storage
- server/gamestore/
- the app/web API client (T-32a owns these)

Protocol changes must be additive only.

## Goal

Close the spec's remaining edge cases so real friend groups don't hit confusing moments, and the host always knows what things cost.

## Do

1. Mid-session join: the new member's buddy gives a 30-second catch-up from the Board (the pitch, the phase, who owns what, what's being built now) and offers open lanes or the playtester role.
2. Friend leaves: their lanes pause. The Director asks the host whether to reassign them or keep them for later. Their in-flight tasks finish or are parked, never dropped.
3. Solo mode: a party of one still works. The Director plays the "other friends" role in ideation with 2 counter-pitches.
4. Scope creep: the Producer flags requests that exceed GameSoul scope and offers a smaller version or a later sprint (reuse T-06 rules), and records the choice.
5. Cost visibility:
   - a live budget meter for the host (spent, remaining, per lane, per agent);
   - buddies state a cost estimate before big jobs (asset batches, many-task sprints) and wait for a yes;
   - at 80% of the budget the host gets a warning, and at 100% new jobs queue until the host raises the budget.
   Store costs per task (the harness and asset router already report them).
6. Mobile polish: call-out, chat and the Board all usable one-handed at 360 px wide; test it in Playwright at phone size.
7. Tests:
   - one scenario test per edge case (mocked models), named after the spec's "Edge cases" row it covers;
   - budget threshold tests (80% warning, 100% queue, host raises the budget);
   - cost estimates are shown before big jobs and wait for a yes;
   - phone-size Playwright checks.

## Done when

- `ci` is green. Each edge case in docs/spec.md "Edge cases" has a test that names it.
- PROGRESS.md marks T-32b done.
