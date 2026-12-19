# Launch readiness

## What it does

Everything the "go hosted" session needs is in the repo and switched off:
a staging and a production Fly app, database migrations that run on boot
and refuse to start on failure, a health check that gates traffic and
drains on shutdown, a shutdown that saves worlds and takes a backup, an
`ops preflight` command that says what is still missing, a manual staging
smoke, and Mike's ordered checklist ([launch.md](../launch.md)). Nothing
deploys until `FLY_API_TOKEN` exists.

## How it works

- **Two environments** (`deploy/fly.toml` production, `deploy/fly.staging.toml`
  staging): own app, volume, `PUBLIC_URL`, `TRUSTED_PROXY = "private"`;
  staging runs `BUILDPARTY_MODELS=fake`, so its smoke is $0.
  `deploy/fly-deploy.sh` picks one with `BP_FLY_CONFIG`.
  [deploy.md](../deploy.md#staging-and-production-t-44) has the table.
- **Migrations** (`server/app/src/migrate.ts`, decision
  [0044](../decisions/0044-boot-migrations.md)): numbered, append-only,
  recorded in `schema_migrations`, all run inside one `BEGIN EXCLUSIVE`
  transaction (the lock). Boot (`boot.ts`) runs them after a requested
  restore and before anything opens the data. A failed migration, a database
  newer than the code, or a lock held past `MIGRATION_LOCK_TIMEOUT_MS`
  (15 s) rolls back and the server exits 1 (`refusing to start: ...`).
  Migration 1 is the party store's baseline (`ensureSchema` in `db.ts`), so
  databases from before T-44 are adopted.
- **Health gates traffic**: Fly's `[[http_service.checks]]` on `/health` and
  `[deploy] strategy = "rolling"`, `wait_timeout = "5m"`. `server.drain()`
  makes `/health` answer 503 `{"ok":false,"draining":true}`; shutdown keeps
  the listener open 2 s after that, for probes already on their way (Fly
  itself stops routing on the kill signal).
- **Shutdown** (`server/app/src/shutdown.ts`): SIGTERM, then drain, close the
  party server (each game server saves its world and quits), close the world
  store, final backup with what is left of 27 s (at least 1 s), even when an
  earlier step failed or hung (the closing steps time out 5 s before the
  deadline); `kill_timeout = 30`.
- **Preflight** (`server/app/src/preflight.ts`, run as `deploy/ops preflight
  [--base <url>] [--strict] [--json]`): PUBLIC_URL (https origin, or
  localhost), TRUSTED_PROXY (needed behind https), data folder writable,
  backups on, off-site backups (R2), an ObjectStore put/get/delete round
  trip, admin account, Anthropic key, the five legal pages (files in
  `docs/legal` and served at `/legal/<page>`), `/metrics` refusing anonymous
  requests (and opening with `METRICS_TOKEN` when set), `/health`. FAIL exits
  1; SKIP means "off until Mike's key"; `--strict` fails on a SKIP. Started
  as root (`flyctl ssh console`), `deploy/ops` switches to the `node` user
  first, like the entrypoint, and the probe removes only its own object and the folders it made, and only when empty.
- **CI**: the `image` job (`deploy/ci-image.sh`) runs `ops preflight` inside
  the compose stack after the smoke; it passes with three SKIPs (admin,
  Anthropic key, R2).
- **Staging smoke** (`.github/workflows/staging-smoke.yml`, manual only, not
  in `ci`): deploy staging, `deploy/smoke.sh`, preflight over `flyctl ssh`,
  then the three-browser party e2e against staging
  (`BP_E2E_BASE_URL`, `app/web/playwright.party.config.ts`). Skips with a
  notice without the token in the `staging` environment.

## How to test it

- `cd server/app && node --import tsx --test tests/migrate.test.ts tests/shutdown.test.ts tests/preflight.test.ts`
  (in `make app-test`).
- `python3 -m unittest tests.test_launch` (Fly configs, workflows, checklist).
- Locally against a running server: `deploy/ops preflight --base http://127.0.0.1:2567`.
- The CI `image` job runs preflight in the real image.

## Limits

- Never deployed: no token yet (Mike's rule). The first real deploy is in
  the go-hosted session; check its logs for `database at migration` and the
  sandbox's "egress locked" line.
- One volume means one machine: a rolling deploy stops the old machine
  before the new one starts, so a deploy has a short gap (seconds to a
  minute), and a failed boot means downtime until a rollback
  ([deploy.md](../deploy.md#staging-and-production-t-44)).
- Migrations cover the party store's database. The world index (`server/worlds`)
  keeps its own `CREATE TABLE IF NOT EXISTS` schema.
- `setup-flyctl@master` is unpinned in `staging-smoke.yml`, as in
  `deploy-app.yml`; the staging token is app-scoped to limit the damage
  ([deploy.md](../deploy.md#flyio-automatic-needs-one-secret)).
- When closing the party server hangs past the 5 s reserve, the world store
  closes and the final backup runs anyway: a world that had not finished
  saving by then may be missing from that backup (the 15-minute one before
  it still has it).
- Preflight's legal check sees that the pages exist and are served, not
  that a lawyer read them.
- The staging smoke runs only the party spec, not the gallery and remix
  specs (those seed data on the server's disk).

## Borrowed from

- Numbered, append-only migrations in a `schema_migrations` table, refused
  when the database is newer: the Rails Active Record and golang-migrate
  (MIT) pattern.
- Migrate under a lock, fail the boot: golang-migrate and Flyway take a
  database lock before migrating; here SQLite's own `BEGIN EXCLUSIVE` is the
  lock (SQLite docs, "Transaction" and `busy_timeout`).
- Migrations on boot rather than Fly's `release_command`: Fly runs the
  release command in a temporary machine without the app's volumes, so it
  cannot reach a SQLite file on the volume (Fly docs, "Run database
  migrations").
- Drain on SIGTERM by failing the health check first: the Kubernetes
  graceful-termination pattern (readiness fails, then the process stops).
- Preflight list: modelled on `fly doctor` and Rails' `bin/rails about`
  style checks, one line per item.
