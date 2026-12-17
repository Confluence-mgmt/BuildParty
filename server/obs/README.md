# server/obs: observability (T-39)

Decision: `docs/decisions/0039-observability.md`.

- `src/logger.ts`: JSON lines `{time, level, msg, reqId, partyId, ...}`,
  `withLogContext`, `bridgeConsole` (production or `BP_LOG_FORMAT=json`),
  `LOG_LEVEL`.
- `src/redact.ts`: secrets, tokens and emails masked by key and by value.
- `src/metrics.ts`: Prometheus registry and text format.
- `src/sources.ts`: party server metrics (parties, players, game servers,
  harness tasks, gate failures, spend, reloads).
- `src/errors.ts`: `ErrorReporter`: Sentry with `SENTRY_DSN`, else logs.
- `src/disk.ts`: data volume and folder sizes for the health page.
- `src/mount.ts`: `mountObs(app, deps)`, the one call in `server/app`.

Endpoints: `GET /metrics` and `GET /api/admin/health` (admin account, or
`Bearer $METRICS_TOKEN`); `METRICS_PORT` serves `/metrics` on
`METRICS_HOST` (default 127.0.0.1) with no auth. Web page: `/admin/health`.

Tests: `make obs-test` (unit tests, then a scripted party run through the
real party server; no models, $0).
