# 0048: usage, not budget (T-48)

Status: accepted (Mike, Dec 17 2026). Task: [T-48](../tasks/T-48-usage-not-budget.md).

## Decision

- **Players and hosts never see money.** No "budget", "cost", "spend" or "$"
  on any player or host screen, in any buddy, Director, Producer or call-out
  line, or in the agents' prompt templates. The message is "your
  subscription covers it": hosts see usage, not limits.
- **"Building this month".** The host's Party tab shows one calm bar with a
  percentage (the party meter's `used`). Near the plan allowance (T-32b's
  80% `WARN_AT`): "You're close to this month's building allowance; your
  plan resets on <date>." At the allowance: "Building pauses until <date>, or
  upgrade your plan." with a placeholder link (`/account#plan`; monetization
  is parked). Hosts have no raise control.
- **Big jobs ask in plain words.** The T-32b/c estimate gate stays as it is
  (same threshold, same yes / not now / cancel); the host hears "this is a
  big one, N tasks, so it'll take a while (about M minutes). Go ahead?" and
  friends hear that it waits for the host. Small jobs never ask.
- **Plan approval** shows what gets built (lanes and task titles), how long
  it should take (`buildMinutes`: tasks per busy lane times 4 minutes,
  rounded up to 5), and for the host a light note ("Uses about 3% of this
  month's building") only from 2%.
- **Dollars are admin only.** The admin health page (T-39) and an "Admin:
  dollars" fold inside the meter, shown when the signed-in account
  `isAdmin` (`ADMIN_ACCOUNT_IDS`), keep spent, per lane, per agent,
  estimates and the raise and set controls.
- **The accounting is unchanged.** `server/budget` keeps its per-party
  dollars, hard cap, holds and estimates; field and route names stay. Only
  the words changed (`server/budget/src/words.ts`, the meter's messages).
- **A strings check in `ci`.** `tools/strings/check.py` (in `make lint`)
  scans string literals, template text and JSX text in `app/web/party/src`,
  `app/web/legal`, `app/flow`, `server/agents/*/src`, the meter's messages
  and every `agents/*/AGENT.md`; it skips comments, imports, `console.*`
  lines, tests and the admin files, and flags a call to the `usd()`
  formatter. Legitimate uses go in `tools/strings/allowlist.txt` with a
  reason. Its tests (seeded violations) are `tests/test_user_strings.py`.

## Why

Mike (Dec 17): users don't want to think about a budget; show usage. The
spend cap still matters because the API key has no spend limit, so the
cap stays and only its wording changes.

## Later

- The reset date is the first of next month, but the meter is still per
  party, not per account per month. When plans exist (monetization), the
  allowance moves to the account and resets for real; the words already fit.
- "Upgrade your plan" points at a placeholder until plans exist.
