# syntax=docker/dockerfile:1
# BuildParty app image (T-17, docs/decisions/0009-m2-app-server.md).
# One image: the party server (server/app), the studio harness with Godot
# 4.6.3 headless and its Web export templates, the web client build, served
# as static files by the party server, and the game worlds (T-22): one
# headless Godot game server per party, started by server/gamehost and
# reached through /play/<partyId> on port 2567 (decision 0022). See docs/deploy.md.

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

# --- Roblox toolchain (T-35): the same pins and SHA-256 checks as CI
# (tools/roblox/tools.lock). The Roblox engine adapter finds the cache by the
# lock's hash under the node user's HOME, so it never downloads at run time.
FROM ${BUILD_IMAGE} AS roblox
COPY tools/roblox/install.sh tools/roblox/tools.lock /pins/roblox/
ENV HOME=/home/node
RUN bin=$(/pins/roblox/install.sh) && "$bin/rojo" --version && "$bin/lune" --version

# --- Worlds (T-22): every multiplayer game (games/*/addons/bp_net), imported
# for `godot --headless --path ... -- --server`, plus its Web export for the
# "Join world" button. Served from /app/worlds/<slug>/{project,web}.
FROM godot AS worlds
COPY games /src/games
COPY scripts/ci /src/scripts/ci
COPY deploy/build-worlds.sh /src/deploy/build-worlds.sh
# build-worlds.sh finds the pinned Godot and templates installed above (cache hit).
RUN /src/deploy/build-worlds.sh /worlds --web

# --- Build: shared packages, harness, party server, web client --------------
FROM ${BUILD_IMAGE} AS build
WORKDIR /app
COPY . .
RUN deploy/build-app.sh /app

# --- Runtime ------------------------------------------------------------------
FROM ${RUNTIME_IMAGE}
# git: the harness makes worker copies with it. setpriv, unshare, prlimit,
# findmnt and pivot_root (util-linux) are in every Debian image.
# T-26c (decision 0026c): party game code runs as uids of the bpgame group
# (61001 and up, one per run), never the app's node user; the bpgame user
# itself (61000) owns nothing and has no shell. The data volume is the app's
# alone (0700).
# libfontconfig1 (T-26e): Godot dlopens it; without it every import prints
# "Unable to load fontconfig" as an ERROR, which fails the harness's build check.
# iptables (T-26g, decision 0026g): the supervisor's egress lock, which rejects
# new outbound connections from the bpgame uids (game servers keep the host network).
RUN if ! command -v git >/dev/null || ! ldconfig -p | grep -q libfontconfig.so.1 || ! command -v iptables >/dev/null; then \
      apt-get update -qq \
      && apt-get install -y -qq --no-install-recommends ca-certificates git libfontconfig1 iptables \
      && rm -rf /var/lib/apt/lists/*; \
    fi \
 && for t in unshare setpriv prlimit findmnt pivot_root nice bash iptables ip6tables; do command -v "$t" >/dev/null || { echo "missing $t" >&2; exit 1; }; done \
 && groupadd -g 61000 bpgame \
 && useradd -u 61000 -g bpgame -M -d /nonexistent -s /usr/sbin/nologin bpgame \
 && mkdir -p /data && chown node:node /data && chmod 0700 /data
COPY --from=godot --chown=node:node /home/node/.cache /home/node/.cache
COPY --from=godot --chown=node:node /home/node/.local /home/node/.local
COPY --from=roblox --chown=node:node /home/node/.cache/buildparty/roblox /home/node/.cache/buildparty/roblox
COPY --from=build /app /app
# Game worlds (T-22), owned by the node user that runs the game servers.
COPY --from=worlds --chown=node:node /worlds /app/worlds
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=2567 \
    DATABASE_PATH=/data/buildparty.sqlite \
    GODOT=/home/node/.cache/buildparty/godot/4.6.3/Godot_v4.6.3-stable_linux.x86_64 \
    BP_WORLDS_DIR=/app/worlds \
    BP_GAME_PORTS=9100-9199 \
    BP_SANDBOX_SOCKET=/run/bp-sandbox/supervisor.sock
WORKDIR /app
VOLUME ["/data"]
EXPOSE 2567
HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||2567)+'/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
# The entrypoint starts the sandbox supervisor (T-26c, root, it only starts
# party game code as bpgame uids) and drops to the node user (uid 1000) for
# the app; see deploy/entrypoint.sh for why it starts as root. Run with an
# init (compose `init: true`, `docker run --init`; Fly has its own) so the
# Godot processes the harness starts are reaped.
ENTRYPOINT ["/app/deploy/entrypoint.sh"]
