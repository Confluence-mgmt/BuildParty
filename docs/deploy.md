# Deploying BuildParty

One Docker image runs the whole app: the party server (`server/app`), the
studio harness with Godot 4.6.3 headless and its Web export templates, and the
web client, which the party server serves as static files. SQLite lives in
`/data` (set `DATABASE_PATH` to move it). Decision:
[0009](decisions/0009-m2-app-server.md).

## What is in the image

| Part | Where | Notes |
|---|---|---|
| Party server | `/app/server/app`, started with `npm start` | Until `server/app` (T-10) is in the repo, a small fallback (`deploy/fallback-server.mjs`) serves `/health` and the web build |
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

## Accounts (T-27)

Passkeys are bound to the site's hostname, so set `PUBLIC_URL` to the real
origin (fly.toml does).

### PUBLIC_URL and TLS proxies (T-27b)

- `PUBLIC_URL` (e.g. `https://buildparty.fly.dev`) is **required when
  `NODE_ENV=production`** (the Docker image sets that). Without it the server
  stops at boot with `PUBLIC_URL is required in production`. It must be just
  the origin: scheme, host and optional port, no path, and https (plain
  http only for localhost, or with `AUTH_INSECURE_COOKIES=1`). The accounts origin
  check, the passkey domain and the session cookie's `Secure` flag all come
  from it, so a TLS proxy in front (Fly, Cloudflare, nginx) no longer turns
  every POST into a 403.
- `TRUSTED_PROXY` (optional): who may set `X-Forwarded-Proto`,
  `X-Forwarded-Host` and `X-Forwarded-For`. A comma list of IP addresses,
  CIDR ranges (`10.0.0.0/8`, `fdaa::/16`) and the words `loopback` and
  `private` (RFC 1918 plus IPv6 unique local). From any other peer those
  headers are ignored. fly.toml sets `private`. With it, the passkey rate
  limit counts each person (the last `X-Forwarded-For` hop) instead of the
  proxy's single address. Behind two proxies (Cloudflare in front of Fly),
  that last hop is Cloudflare's address, so the limit is per Cloudflare edge.
  `private` trusts every machine on your private network (on Fly, every app
  in the org's 6PN network), not only the edge proxy: such a machine could
  pick its own rate-limit bucket, though never the origin (`PUBLIC_URL`
  decides that). List exact addresses instead if that matters.
- Dev (no `NODE_ENV=production`): `PUBLIC_URL` may be left out; the origin
  is then the request's own (the `Host` header, or the forwarded headers from
  a trusted proxy, e.g. a local tunnel; the first `X-Forwarded-Proto` and
  `X-Forwarded-Host` values count, as in Express).

### Security settings (T-32a)

- `TRUSTED_PROXY` also keys the "start a party" limit (10 a minute per
  client): behind Fly each person counts, not the proxy.
- `TICKET_SECRET` (optional, 32+ characters): the key that signs member
  tickets (`/play` world links) and call-out screenshot links. Without it the
  server makes a random key once and keeps it in its SQLite file, which is
  fine for one machine. Set it when several machines share the parties.
- Game worlds listen on `127.0.0.1` only; the party server's `/play` proxy is
  the way in, and it wants a member ticket before it gives out a slot. The
  Edgegap image passes `--bind=0.0.0.0` because players reach it directly.
- Call-out screenshots: 50 MB per party (oldest resolved call-outs go first),
  deleted 30 days after the call-out is resolved (hourly sweep), 5 MB at once
  and 10 MB an hour per member, members-only links. Decision 0032a.

Optional: `ADMIN_ACCOUNT_IDS` (your account id from `GET /auth/me`, then
restart) and `DISCORD_CLIENT_ID` plus `DISCORD_CLIENT_SECRET` for "Continue
with Discord". Details: `server/auth/README.md`.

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

3. Make a deploy token scoped to that app only:

   ```sh
   fly tokens create deploy --app buildparty --expiry 8760h
   ```

4. In GitHub, Settings, Environments, open `production` (the first
   deploy-app run creates it; or click New environment). Under Deployment
   branches and tags choose Selected branches and add `main`. Add the token
   there as the environment secret `FLY_API_TOKEN`. An environment secret
   limited to `main` can't be read by a workflow on any other branch, which
   matters because worker sessions push branches unattended.

The next merge to `main` deploys to `https://buildparty.fly.dev/`, and the
workflow checks the live `/health` and web page (it never creates a party
in production). With an org-scoped token instead, the workflow also creates
the app and the volume itself on its first run.

The workflow runs only on `main` (a manual run on another branch is
skipped). The flyctl installer is Fly's own
`superfly/flyctl-actions/setup-flyctl@master`, as Fly's docs show; it is
unpinned. Only the Deploy step has the token in its env, but a compromised
action could swap the flyctl binary that receives it, so use an app-scoped
deploy token (step 3) in a main-only environment (step 4). Pin the action to
a commit SHA, or install a fixed flyctl version, for stricter control.

## Staging and production (T-44)

Two Fly apps from one image, each with its own volume and token:

| | Production | Staging |
|---|---|---|
| Config | `deploy/fly.toml` | `deploy/fly.staging.toml` |
| App, volume | `buildparty`, `buildparty_data` | `buildparty-staging`, `buildparty_staging_data` |
| `PUBLIC_URL` | `https://buildparty.fly.dev` (the domain later) | `https://buildparty-staging.fly.dev` |
| `TRUSTED_PROXY` | `private` | `private` |
| Models | live with `ANTHROPIC_API_KEY`, else paused | `fake` (scripted, $0) |
| Deployed by | `deploy-app.yml` on every main push | `staging-smoke.yml`, by hand only |
| Token | `FLY_API_TOKEN` in the `production` environment | `FLY_API_TOKEN` in the `staging` environment |

`deploy/fly-deploy.sh` takes the config from `BP_FLY_CONFIG` (default
production). Create staging once like production:

```sh
flyctl apps create buildparty-staging
flyctl volumes create buildparty_staging_data --app buildparty-staging --region gru --size 1 --yes
fly tokens create deploy --app buildparty-staging --expiry 8760h   # into the staging environment
```

What a deploy does, in order:

1. **Migrations on boot** (`server/app/src/migrate.ts`, decision
   [0044](decisions/0044-boot-migrations.md)): after a requested restore and
   before anything opens the data, numbered migrations run inside one
   exclusive SQLite transaction (the lock; a second process waits
   `MIGRATION_LOCK_TIMEOUT_MS`, default 15 s, then refuses). A failure rolls
   the whole run back and the server exits 1 with `refusing to start: ...`;
   a database newer than the image refuses the same way.
2. **Health gates traffic**: `[deploy] strategy = "rolling"`,
   `wait_timeout = "5m"`: Fly starts the new machine and routes to it only
   once `GET /health` answers 200. A machine that refused to start never
   does, so the deploy fails with the data untouched.
3. **Graceful shutdown** (`server/app/src/shutdown.ts`): on SIGTERM
   (`kill_signal`), `/health` answers 503 (`{"ok":false,"draining":true}`),
   the party server closes and each running game server saves its world and
   quits, the world store closes, then the final backup runs with what is
   left of 27 s, inside `kill_timeout = 30`.
4. **Preflight**: `flyctl ssh console --app <app> -C "/app/deploy/ops preflight"`
   ([features/launch.md](features/launch.md)).

**Rolling back.** `flyctl releases --app buildparty --image` lists the
images; `flyctl deploy --app buildparty --config deploy/fly.toml --image <previous image>`
puts one back. If the newer image ran a migration, the older one refuses
the database ("newer than this code"): restore the backup taken at shutdown
first (`BACKUP_RESTORE_AT`, [ops/backup.md](ops/backup.md)).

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
