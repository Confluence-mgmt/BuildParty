# T-48: show usage, not budget (no money talk to players)

Repo: Confluence-mgmt/BuildParty ONLY. Set BP_TASK=T-48. Allowed protected paths: none.
Can start now. Runs alongside T-34, T-26c and T-47. It only changes user-facing copy and components, not accounting.

Files you own:

- the app/web budget meter, plan approval and cost-preview components;
- the buddy, director and producer prompt text that mentions cost;
- a user-facing strings check.
Leave server/budget/ accounting logic as it is (T-32c). Internal field names may stay.

## Mike's direction (Dec 17)

Users don't want to think about a budget. The message is "your subscription covers it", and we show usage, not limits.

## Do

1. **Remove money language from every player and host screen.**
   - No "budget", "$", "cost", "spend" or dollar estimates.
   - Plan approval says what will be built, how long it should take, and a light usage note ("uses about 3% of this month's building"), or nothing at all when the share is small.
2. **Usage meter.** A calm "Building this month" bar with a percentage, in the host menu, not on the main screen. No hard numbers in dollars.
   - Near the plan allowance (from T-32b's 80% threshold): a soft note, "You're close to this month's building allowance; your plan resets on <date>."
   - At the allowance: tasks park with "Building pauses until <date>, or upgrade your plan." Show the upgrade link as a placeholder, since monetization is parked.
3. **Buddies.** Before big jobs, instead of a cost estimate, the buddy says it in plain words: "This is a big one, it'll take a while. Go ahead?" Only ask when a job is large; never mention money.
4. **Admin only.** Dollar figures stay visible on the admin health and usage pages (isAdmin), for Mike.
5. **Strings check in `ci`.** Scan the app/web user-facing strings and the agent prompt templates. Fail on budget, $, cost or spend outside admin routes. Keep an allowlist file for legitimate uses.

## Tests

- The strings check, with seeded violations caught.
- Playwright on the plan approval and the meter at phone size, with screenshots in the PR.
- Mocked buddy replies before a big job contain no money words.
- An admin still sees dollars; a host doesn't.

## Done when

- `ci` is green. The PR shows before and after screenshots. PROGRESS.md marks T-48 done.
