# T-41: rate-limit and abuse audit across all routes

Repo: Confluence-mgmt/BuildParty ONLY. Set BP_TASK=T-41. Allowed protected paths: none.
Wave 2. Runs in parallel with T-35 and T-43.

Files you own: the server/app middleware, and route guards on any route. Don't change business logic.

## Do

1. Generate a route inventory (docs/ops/routes.md) from the code: every HTTP route and WebSocket message, with its auth requirement, rate limit, body limit and owner. Add a test that fails when a new route is added without an entry.
2. Apply one consistent limiter to every route. Key it per client (the trusted-proxy address from T-27b) and per account or member where there is one, with sensible defaults per route class (auth, write, read, upload, WebSocket messages). Set body size limits and timeouts (slow clients).
3. WebSocket: per-connection message rate and size caps on the party room, the game proxy and call-outs.
4. Test matrix: each route class returns 429 past its limit, oversize bodies return 413, unauthenticated writes return 401 or 403, and slow-body requests time out.

## Done when

- `ci` is green. The route inventory is complete, with the test enforcing it.
- PROGRESS.md marks T-41 done.
