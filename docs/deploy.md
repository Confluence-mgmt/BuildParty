# Deploying BuildParty

One Docker image runs the whole app: the party server (`server/app`), the
studio harness with Godot 4.6.3 headless and its Web export templates, and the
web client, which the party server serves as static files. SQLite lives in
`/data` (set `DATABASE_PATH` to move it). Decision:
[0009](decisions/0009-m2-app-server.md).

## What is in the image

| Part | Where | Notes |
|---|---|---|
| Party server | `/app/server/app`, started with `npm start` | Before T-10 merged, a small fallback (`deploy/fallback-server.mjs`) served `/health` and the web build |
| Web client | `/app/app/web/dist` (or `/app/app/web` without a build) | Served at `/` with SPA fallback; `WEB_DIR` overrides |
| Harness | `/app/server/harness`, `gates`, `flow` | Needs `ANTHROPIC_API_KEY` only for live builds |
| Godot | `$GODOT`, templates in `~node/.local/share/godot` | Same version and SHA-256 pins as CI (`scripts/ci/`) |

Env: `PORT` (2567), `HOST` (0.0.0.0), `DATABASE_PATH`
(`/data/buildparty.sqlite`), `PUBLIC_URL` (base of invite links),
`ANTHROPIC_API_KEY` (optional). Health check: `GET /health`.

The container starts as root only to make `/data` writable (Fly.io and many
VPS volumes mount root-owned), then `deploy/entrypoint.sh` drops to the `node`
user (uid 1000) before anything else runs. Run it with an init process
(`docker run --init`, compose `init: true`; Fly has its own) so Godot child
processes are reaped.

## Local and CI: docker compose

```sh
docker compose up --build        # http://localhost:2567
deploy/smoke.sh                  # /health, the web build, create a party
docker compose down              # add -v to delete the SQLite volume
```

CI's `image` job (part of the `ci` gate) builds the image with layer caching,
then `deploy/ci-image.sh` starts it with compose and checks `/health`, the web
page, a party created through the API, that no app process runs as root,
that Godot runs inside, and that the party survives a restart.

Behind a TLS-intercepting proxy without access to the Debian mirrors, build
with `--build-arg RUNTIME_IMAGE=node:22-bookworm` (the full image already has
git, so no apt step runs).

## Fly.io (automatic, needs one secret)

`.github/workflows/deploy-app.yml` runs on every push to `main`. Without the
`FLY_API_TOKEN` secret it prints a notice and passes. It is not part of the
`ci` gate, so a deploy problem never blocks a merge. Config:
`deploy/fly.toml`: one machine (`--ha=false`), a 1 GB volume for SQLite,
the `/health` check, and auto-stop when idle with `min_machines_running = 0`,
so it costs close to nothing when nobody plays.

**Needs from Mike (optional, M2 works without it): `FLY_API_TOKEN`.**

1. Make a Fly.io account (a card is required) and install `flyctl`.
2. Create the app and its volume once (the app name in `deploy/fly.toml` is
   `buildparty`; if it is taken, pick another and change `app` and
   `PUBLIC_URL` there):

   ```sh
   flyctl apps create buildparty
   flyctl volumes create buildparty_data --app buildparty --region gru --size 1 --yes
   ```

3. Make a deploy token scoped to that app only, and add it as the repo secret
   `FLY_API_TOKEN` (Settings, Secrets and variables, Actions):

   ```sh
   fly tokens create deploy --app buildparty --expiry 8760h
   ```

The next merge to `main` deploys to `https://buildparty.fly.dev/`, and the
workflow smoke-tests the live URL. With an org-scoped token instead, the
workflow also creates the app and the volume itself on its first run.

## Render

New, Web Service, from this repo with runtime Docker (it finds the root
`Dockerfile`). Add a disk mounted at `/data` (Render disks need a paid
instance), set the health check path to `/health`, and set `PUBLIC_URL` to
the service URL. One instance only: SQLite is a single file.

## Any VPS with Docker

```sh
git clone <this repo> && cd BuildParty
PUBLIC_URL=https://your.domain docker compose up -d --build
```

Put a TLS proxy in front (Caddy: `your.domain { reverse_proxy localhost:2567 }`).
Back up the `buildparty_data` volume. WebSockets (Colyseus) pass through
Caddy and Fly without extra config.

## Not covered here

Game-room hosting on Edgegap (M3) and custom domains.
