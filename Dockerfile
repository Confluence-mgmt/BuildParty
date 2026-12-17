# syntax=docker/dockerfile:1
# BuildParty app image (T-17, docs/decisions/0009-m2-app-server.md).
# One image: the party server (server/app), the studio harness with Godot
# 4.6.3 headless and its Web export templates, and the web client build,
# served as static files by the party server. See docs/deploy.md.

# Node LTS, the same major as CI (actions/setup-node in .github/workflows).
# Build stages use the full image (curl, unzip, git, python3, make, g++ are
# already there); the runtime uses slim. Networks that block the Debian
# mirrors can build with --build-arg RUNTIME_IMAGE=node:22-bookworm.
ARG BUILD_IMAGE=node:22-bookworm
ARG RUNTIME_IMAGE=node:22-bookworm-slim

# --- Godot: same version and SHA-256 pins as CI (scripts/ci/) ---------------
FROM ${BUILD_IMAGE} AS godot
COPY scripts/ci/install-godot.sh scripts/ci/lib.sh scripts/ci/godot-version scripts/ci/checksums.sha256 /pins/
# Installs into the node user's cache paths, where scripts/ci/install-godot.sh
# (and so the harness's GodotChecks.prepare()) finds it without downloading.
ENV HOME=/home/node
RUN /pins/install-godot.sh --templates \
 && "$HOME/.cache/buildparty/godot/$(cat /pins/godot-version)/Godot_v$(cat /pins/godot-version)-stable_linux.x86_64" --headless --version

# --- Build: shared packages, harness, party server, web client --------------
FROM ${BUILD_IMAGE} AS build
WORKDIR /app
COPY . .
RUN deploy/build-app.sh /app

# --- Runtime ------------------------------------------------------------------
FROM ${RUNTIME_IMAGE}
# git: the harness makes worker copies with it. setpriv (util-linux) is in
# every Debian image.
RUN if ! command -v git >/dev/null; then \
      apt-get update -qq \
      && apt-get install -y -qq --no-install-recommends ca-certificates git \
      && rm -rf /var/lib/apt/lists/*; \
    fi \
 && mkdir -p /data && chown node:node /data
COPY --from=godot --chown=node:node /home/node/.cache /home/node/.cache
COPY --from=godot --chown=node:node /home/node/.local /home/node/.local
COPY --from=build /app /app
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=2567 \
    DATABASE_PATH=/data/buildparty.sqlite \
    GODOT=/home/node/.cache/buildparty/godot/4.6.3/Godot_v4.6.3-stable_linux.x86_64
WORKDIR /app
VOLUME ["/data"]
EXPOSE 2567
HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||2567)+'/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
# The entrypoint drops from root to the node user (uid 1000) before starting
# anything; see deploy/entrypoint.sh for why it starts as root. Run with an
# init (compose `init: true`, `docker run --init`; Fly has its own) so the
# Godot processes the harness starts are reaped.
ENTRYPOINT ["/app/deploy/entrypoint.sh"]
