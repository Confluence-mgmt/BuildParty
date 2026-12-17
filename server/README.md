# server/

TypeScript services: party service (Board), Colyseus rooms, the agent
harness wrapper (T-05), question flow (T-06, `server/flow/`), gates (T-07) and
the end-to-end studio pipeline (T-08, `server/e2e/`).

Hot reload into a running world is `server/livereload/` (T-20, decision 0020).
The game store is `server/gamestore/` (T-28, decision 0028): one git repo per user game, versions, builds, export.
