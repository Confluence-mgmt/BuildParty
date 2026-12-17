# syntax=docker/dockerfile:1
# Game-server image for Edgegap (T-22): one game world, headless Godot, no
# party server. Built and pushed by server/gamehost/bin/edgegap-push.sh from
# the repo root:  docker build -f server/gamehost/edgegap/Dockerfile --build-arg GAME=mp-smoke .
# Edgegap passes BP_GAME_TOKEN (and BP_PARTY_ID) as environment variables per
# deployment; the server listens on 9080 (the app version's "gameport", WS,
# TLS upgrade on).
ARG BUILD_IMAGE=node:22-bookworm
ARG RUNTIME_IMAGE=debian:bookworm-slim

FROM ${BUILD_IMAGE} AS world
ARG GAME
COPY scripts/ci /src/scripts/ci
COPY deploy/build-worlds.sh /src/deploy/build-worlds.sh
COPY games /src/games
RUN test -n "$GAME" && /src/deploy/build-worlds.sh /worlds "/src/games/$GAME" \
 && cp "$("/src/scripts/ci/install-godot.sh")" /godot \
 && mv "/worlds/$GAME/project" /game

FROM ${RUNTIME_IMAGE}
RUN useradd --create-home --uid 1000 game
COPY --from=world /godot /usr/local/bin/godot
COPY --from=world --chown=game:game /game /game
USER game
ENV XDG_DATA_HOME=/home/game/.local/share
EXPOSE 9080
# --max-players matches the party cap (6). --bind=0.0.0.0: Edgegap players connect
# straight to the container, so it listens on every interface (T-32a; the
# default, 127.0.0.1, is for worlds behind the party server's /play proxy).
CMD ["sh", "-c", "exec godot --headless --path /game -- --server --bind=0.0.0.0 --port=9080 --token=\"$BP_GAME_TOKEN\" --max-players=6"]
