# T-44: launch readiness (deploy config + Mike's checklist)

- Wave: 5 (M5) · Depends on: the UI wave · Milestone: M5
- Allowed protected paths: .github/workflows/

## Goal

Everything needed to go hosted is written, tested and switched off, so the
"go hosted" session is Mike adding keys, not engineering. No hosting, domain
or paid service is bought in this task (Mike's rule): every deploy step skips
until `FLY_API_TOKEN` exists.

## Files

- `deploy/` (owned): `fly.toml` (production), `fly.staging.toml` (new),
  `fly-deploy.sh` (config per environment), `ops` + `preflight.ts` (new),
  `ci-image.sh` (runs preflight on the compose stack).
- `server/app/src/migrate.ts` (new, boot-time migrations), `boot.ts`
  (migrate before anything opens the data; health drains on shutdown;
  shutdown saves worlds then backs up), `db.ts` (schema as migration 1).
- `.github/workflows/staging-smoke.yml` (new, manual), `deploy-app.yml`
  (production config named explicitly).
- `app/web/playwright.party.config.ts`: `BP_E2E_BASE_URL` runs the party e2e
  against a deployed server instead of starting one.
- Docs: `docs/launch.md`, `docs/deploy.md`, `docs/features/launch.md`,
  `docs/decisions/0044-boot-migrations.md`, `docs/progress/T-44.md`.

## Acceptance checks (each becomes a test or CI step, written first)

1. Both Fly configs parse, name different apps, set `PUBLIC_URL` (https, its
   own app) and `TRUSTED_PROXY`, gate traffic on `/health`, and give
   shutdown at least 30 s (`tests/test_deploy.py`).
2. Migrations: a fresh database migrates to the latest version; a second run
   does nothing; a failing migration rolls back, records nothing and throws;
   a database newer than the code refuses; a held lock refuses after its
   timeout; boot exits non-zero on a failed migration
   (`server/app/tests/migrate.test.ts`).
3. `/health` answers 503 once shutdown starts, and shutdown closes worlds
   before the final backup (`server/app/tests/shutdown.test.ts`).
4. `ops preflight` prints a PASS/FAIL/SKIP list and exits 1 on any FAIL; with
   `--strict` a SKIP fails too (`server/app/tests/preflight.test.ts`).
5. CI `image` job runs `ops preflight` inside the compose stack and passes.
6. `docs/launch.md` holds the ordered checklist with a time estimate per item
   and a table of what is OFF until each key exists (`tests/test_deploy.py`).
7. `staging-smoke` is manual-only, skips without the token, and never runs
   in `ci` (`tests/test_deploy.py`).

## Out of scope

- Buying hosting, a domain or any key; a real deploy (no token yet).
- Desktop export templates in the image (T-45 follow-up).
- Postgres.
