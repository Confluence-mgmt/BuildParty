# T-17: Deploy readiness (Docker image, compose, deploy workflow)

- Wave: M2 wave 2 · Depends on: T-09 · Milestone: M2
- Allowed protected paths: .github/workflows/

## Goal

The whole app runs from one image anywhere, and deploys to Fly.io with one
secret when Mike adds it, without blocking anything before then.

## Files

- `Dockerfile`, `.dockerignore`, `docker-compose.yml`
- `deploy/` (entrypoint, fallback server, `fly.toml`, smoke script)
- `.github/workflows/ci.yml` (new `image` job in the `ci` gate),
  `.github/workflows/deploy-app.yml`
- `docs/deploy.md`, `tests/test_deploy.py`, `docs/PROGRESS.md`

## Do

1. Multi-stage Dockerfile: Node LTS; Godot 4.6.3 headless plus the Web
   export templates, verified against `scripts/ci/checksums.sha256`; builds
   `server/app`, `server/harness` and `app/web`, and serves the web build as
   static files from the server; non-root user; healthcheck.
2. `docker-compose.yml`: the app plus a volume for SQLite.
3. CI job `image`: build, start with compose, hit `/health`, create a party
   through the API (skipped with a notice until `server/app` exists, T-10).
4. `deploy/fly.toml`: one machine, SQLite volume, health check, auto-stop.
5. `deploy-app.yml`: on main, deploy with flyctl when `FLY_API_TOKEN`
   exists, otherwise skip with a notice. Never part of `ci`.
6. `docs/deploy.md`: Fly, Render, any VPS with Docker; the one secret.

## Acceptance checks (each becomes a test or CI step, written first)

- `ci` green, with the `image` job passing (`tests/test_deploy.py` checks
  the static contract; the `image` job runs the container).
- Without the token, deploy-app skips cleanly.
- PROGRESS.md updated; T-17 done, with "Needs from Mike: FLY_API_TOKEN
  (optional, M2 works without it)".

## Out of scope

Game-room hosting on Edgegap (M3), custom domains, the party server itself
(T-10) and the web client (T-11).
