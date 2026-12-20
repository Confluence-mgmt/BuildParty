#!/usr/bin/env bash
# Deploy step of .github/workflows/deploy-app.yml (T-17) and staging-smoke.yml (T-44).
# Without FLY_API_TOKEN it prints a notice and exits 0: deploying is optional
# and must never block anything. With the token it creates the Fly app and its
# volume on the first run (needs an org-scoped token; with an app deploy token,
# create them once by hand, see docs/deploy.md), then deploys.
set -euo pipefail
cd "$(dirname "$0")/.."
# T-44: BP_FLY_CONFIG picks the environment: deploy/fly.toml (production,
# the default) or deploy/fly.staging.toml.
CONFIG=${BP_FLY_CONFIG:-deploy/fly.toml}
APP=$(awk -F'"' '/^app *=/ {print $2; exit}' "$CONFIG")
REGION=$(awk -F'"' '/^primary_region *=/ {print $2; exit}' "$CONFIG")
VOLUME=$(awk -F'"' '/^ *source *=/ {print $2; exit}' "$CONFIG")

if [ -z "${FLY_API_TOKEN:-}" ]; then
  echo "::notice title=deploy-app skipped::No FLY_API_TOKEN secret, so nothing was deployed. M2 works without it; see docs/deploy.md to turn deploys on."
  exit 0
fi

FLY=${FLYCTL:-flyctl}
if ! "$FLY" status --app "$APP" >/dev/null 2>&1; then
  echo "Creating Fly app $APP"
  "$FLY" apps create "$APP" || {
    echo "::error::Could not create the Fly app $APP. With an app-scoped deploy token, create it once by hand: flyctl apps create $APP && flyctl volumes create $VOLUME --app $APP --region $REGION --size 1 --yes"
    exit 1
  }
fi
if ! "$FLY" volumes list --app "$APP" 2>/dev/null | grep -q "$VOLUME"; then
  echo "Creating volume $VOLUME in $REGION"
  "$FLY" volumes create "$VOLUME" --app "$APP" --region "$REGION" --size 1 --yes
fi
"$FLY" deploy . --app "$APP" --config "$CONFIG" --dockerfile Dockerfile --remote-only --ha=false
echo "Deployed: https://$APP.fly.dev/ (health: https://$APP.fly.dev/health)"
