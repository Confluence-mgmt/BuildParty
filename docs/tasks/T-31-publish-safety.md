# T-31: publish safety, content levels, reports

- Wave: M4 wave 2 (with T-29 gallery, T-30 remix) · Depends on: T-27, T-28 · Milestone: M4
- Allowed protected paths: (none)

## Goal

Nothing unsafe or infringing gets into the public gallery, and if something
slips through, it can be reported and pulled fast.

## Files

- `server/safety/` (new): policy, content levels, classifier (Haiku 5.5, text
  and vision), `PublishChecks`, reports, moderation, append-only audit log,
  router at `/safety`, tests, live suite `safety-live`
- `docs/policy/content.md` (the rules shown at publish time)
- Small hooks: `server/auth` (`requireAccount` for other routers),
  `server/agents/buddy` (the party's level in the buddy's system prompt),
  `server/assets` (the level in image prompts), `server/app` (mount
  `/safety`, party level to buddies and assets)
- `app/web`: admin queue page `/admin`, Report button, policy notice, party
  content level picker
- `Makefile` targets `safety-test` (in `make test`) and `safety-live`,
  `deploy/build-app.sh`, decision `0031-publish-safety.md`

## Do

1. `PublishChecks.run(gameVersion)` returns `{pass, issues[]}`: text (title,
   pitch, recipe, in-game strings from scenes) through a claude-haiku-5-5
   classifier with the written policy (sexual content involving minors, hate,
   harassment, real-person targeting, extremist content, a named commercial
   game or IP); images (cover, style frames, sprites) through a vision check
   with the same policy; the IP guard from T-06. Issues say what to change;
   the buddy relays them in plain words.
2. Content level per party and per game (everyone / teen / mature). Buddies
   and asset generation follow the party's level. The gallery default is
   "everyone" unless the viewer changes it.
3. Reports: a reason plus text, rate limited per user. N distinct reporters
   auto-hide a game pending admin review.
4. Admin queue (isAdmin accounts only): reported games; hide, restore,
   unpublish, ban from publishing. Every action goes to an append-only audit
   log.
5. Policy file `docs/policy/content.md`.
6. Tests: classifier verdicts mocked per category; content-level gates; the
   report threshold auto-hides; non-admins get 403 on admin routes; the audit
   log is written for every admin action. Live suite `safety-live` (under $1)
   on a small labeled set records precision and recall in PROGRESS.md.

## Acceptance checks (each becomes a test, written first)

- Every policy category has a blocking test (`server/safety/tests/checks.test.ts`).
- Content-level gates (`tests/levels.test.ts`).
- Report threshold auto-hides; per-user rate limit (`tests/routes.test.ts`).
- Non-admins get 403 on every admin route; signed-out get 401 (`tests/routes.test.ts`).
- Every admin action writes one audit row; the audit log refuses UPDATE and
  DELETE (`tests/moderation.test.ts`).
- `ci` green; PROGRESS.md updated with "Mike: confirm which account is admin".

## Out of scope

Human moderation staffing; legal terms of service text (pre-launch item for
Mike); the gallery itself (T-29 calls `PublishChecks` and the report hook).
