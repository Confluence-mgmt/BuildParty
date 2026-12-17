# T-39: observability

Milestone M5, wave 1 (parallel with T-34, T-40, T-42). Brief from the
planner (`build-process/m5/T-39.md`); decision `docs/decisions/0039-observability.md`.

Allowed protected paths: none.

## Files owned

- `server/obs/` (new)
- one middleware registration line in `server/app/src/server.ts`
- the admin health page in `app/web` (`/admin/health`)

Do not touch `server/harness/` engine code (T-34).

## Do

1. Structured JSON logger (pino or an equivalent) with a request id and a
   party id on every line. Redact secrets, tokens and emails; test it.
2. `/metrics` in Prometheus text format, admin-only or on an internal port:
   HTTP latency and errors per route; active parties and players; game
   servers running; harness tasks by status; gate failure counts; model
   spend per hour; reload durations.
3. ErrorReporter adapter: Sentry when `SENTRY_DSN` exists, otherwise logs
   only. Tests use a mock.
4. Admin health page: uptime, the key metrics, recent errors, disk use
   (data volume, screenshots, game repos).

## Acceptance checks (each is a test)

- `ci` is green.
- Metrics appear after a scripted party run in a test
  (`server/obs/tests/party.test.ts`).
- Redaction is tested (`server/obs/tests/redact.test.ts`, plus the log,
  Sentry and party-run checks).
- `docs/PROGRESS.md` marks T-39 done, with "Optional: SENTRY_DSN".

## Out of scope

- Turning existing `console.log` calls into logger calls one by one (the
  console bridge covers them in production).
- Dashboards and alert rules for a Prometheus server (none is hosted yet).
