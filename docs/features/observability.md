# Observability

## What it does

Structured logs, Prometheus metrics, error reports and an admin health page
(`/admin/health`) for the party server.

## How it works

- `server/obs/src/` (no new dependency, one `mountObs` line in the party
  server): `logger.ts` (JSON lines with `reqId` and `partyId`), `redact.ts`
  (secrets, tokens and emails), `metrics.ts` and `sources.ts` (`GET /metrics`
  for admins or `Bearer $METRICS_TOKEN`), `errors.ts` (`ErrorReporter`:
  Sentry when `SENTRY_DSN`, else logs), `disk.ts`, `mount.ts`.
- Decision: [0039](../decisions/0039-observability.md).

## How to test it

- `make obs-test` (includes a scripted party run through the real server).

## Limits

- Sentry is off until `SENTRY_DSN` exists (optional).

## Borrowed from

Prometheus text format and the Sentry envelope format.
