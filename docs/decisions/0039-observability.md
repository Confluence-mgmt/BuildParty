# 0039: observability

Status: accepted (T-39, orchestrator call, reversible).

## What we chose

- **No logging or metrics dependency.** `server/obs/` has a small pino-like
  JSON logger and a Prometheus text-format registry (counters, gauges,
  histograms, scrape-time collectors). Both are a few hundred lines, fully
  tested, and add no packages, licences or supply-chain surface to the image.
- **One line in the party server.** `mountObs(app, ...)` is the first call in
  `createPartyServer`'s Express setup. It adds the request middleware,
  `/metrics`, `/api/admin/health`, an error middleware (added on the next tick,
  so it sits after every route) and the process hooks.
- **Every log line has `reqId` and `partyId`** (`null` when unknown). They
  come from an `AsyncLocalStorage` context set per request (the party id from
  the path or `?party=`), from fields, or from a `p_...` id in the text. An
  incoming `x-request-id` is kept when well formed, so a proxy's id carries
  through; the id goes back in `x-request-id`.
- **Console lines become JSON lines in production** (`NODE_ENV=production`
  or `BP_LOG_FORMAT=json`; `BP_LOG_FORMAT=text` turns it off). The existing
  `console.log("[buildparty] ...")` calls stay as they are and come out
  structured and redacted. Tests and local runs keep plain text.
- **Redaction before writing, everywhere**: log fields, console objects,
  metric labels, error reports and the health page. By key (token, secret,
  password, authorization, cookie, api key, dsn, session, csrf...) and by
  value (emails, bearer tokens, provider keys, JWTs, AWS key ids, query
  string secrets, URL userinfo, and any 40+ character random string, which is
  what every BuildParty token is). Party, member and task ids stay readable.
- **Metrics are read, not pushed.** Collectors read live rooms (parties,
  players, tasks by status), the game manager (servers by status) and the
  party SQLite at scrape time: gate failures from the append-only `events`
  log (a gate counts when it turns to `fail`; the same fail sent with the
  next move is not counted again; rework resets), spend from
  T-32b's `budget_costs` (last hour and total, by agent). Reload durations
  come from T-20b's `live.onEvent`. So no agent or harness code changed.
- **Access**: `/metrics` and `/api/admin/health` are for admin accounts
  (T-27 `ADMIN_ACCOUNT_IDS`), or a scraper with `Authorization: Bearer
  $METRICS_TOKEN` (16+ characters). `METRICS_PORT` also serves `/metrics`
  without auth on `METRICS_HOST` (default `127.0.0.1`), for a sidecar.
- **ErrorReporter**: Sentry when `SENTRY_DSN` is a DSN (an envelope over
  HTTPS, no SDK, 30 per minute [guess], 5 s timeout, a failed send is logged
  once a minute and never thrown); otherwise logs only. Both keep the last 50
  errors for the health page. Thrown route errors (not 4xx from parsers) and
  uncaught exceptions (via `uncaughtExceptionMonitor`, so the crash behaviour
  is unchanged) are reported. Unhandled rejections are not hooked: adding a
  listener would stop Node from crashing on them.
- **Disk use** is cached for 60 s and the walk stops at 200,000 files
  (shown as "+"). Folders: database (+ WAL), game repos, screenshots
  (call-out shots), world saves, builds (play dir + object store).

## Left for later

- Sentry needs `SENTRY_DSN` from Mike (optional). `SENTRY_ENVIRONMENT` and
  `SENTRY_RELEASE` (or `BP_VERSION`) tag events.
- No Prometheus server or alerting is hosted (Fly is off until
  `FLY_API_TOKEN`); Fly can scrape `METRICS_PORT` once deployed.
- Party ids on lines from inside rooms and agents depend on the text naming
  the party; wrapping agent work in `withLogContext` would make it exact.
