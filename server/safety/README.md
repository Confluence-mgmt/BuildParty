# server/safety: publish safety (T-31)

Nothing unsafe or infringing gets into the public gallery, and anything that
slips through can be reported and pulled fast. Decision:
`docs/decisions/0031-publish-safety.md`. Rules people see:
`docs/policy/content.md` (the classifier reads the same file).

- `createPublishChecks` / `safety.checks.run(input)`: IP guard, Haiku text and
  vision checks, content-level gate, bans. `relay(result)` is what the buddy
  says.
- Content levels (`src/levels.ts`, no dependencies): `levelRule()` for buddy
  prompts, `imageLevelRule()` for image prompts, `allowedLevels(viewer)` for
  the gallery filter.
- `createSafety()`: the store (levels, reports, game states, bans, audit log)
  and the router mounted at `/safety` on the party server
  (`server/app/src/safety.ts`). Routes are listed at the top of
  `src/safety.ts`.

| Variable | What |
|---|---|
| `ADMIN_ACCOUNT_IDS` | Admin accounts (T-27). Sign up, read your id on `/account`, add it, restart. The queue is at `/admin`. |
| `SAFETY_REPORT_THRESHOLD` | Distinct reporters that hide a game (default 3). |
| `BUILDPARTY_MODELS` | `live`: Haiku 5.5; `fake`: scripted, passes unless a test scripts a verdict; `none`: every publish fails closed. |

Tests: `make safety-test` ($0). Live: `make safety-live` (labeled set,
precision and recall in `build/safety-live.json`, well under $1).
