# T-31b: gallery and safety bug fixes

- Wave: M4 (after T-29 and T-31) · Runs with: T-32a, T-32b, T-26, T-30 · Milestone: M4
- Allowed protected paths: (none)

## Goal

Fix the real bugs a read-only check proved on main `ab2fb24`, each with a test
that fails there and passes after.

## Files

- `server/gallery/`, `server/safety/`, their tests
- In `server/app/src/server.ts`: only the `/play/<slug>--vN/` route and the
  gallery and safety registration; `server/app/src/safety.ts` (safety wiring)
- New `server/app/tests/gallery-t31b.test.ts`
- Stay out of (T-32a): `server/auth/`, `server/gamehost/`, the app
  middleware, call-out screenshot storage, GameStore create.

## Required fixes

1. `/play/<slug>--vN/` served private and admin-hidden games to anyone. Gate
   it with one shared `canView(viewer, game, version)`, also used by the game
   page. Tests for logged-out, guest, owner and admin × private, link,
   public, hidden, unpublished.
2. Content level isn't enforced for viewers (`?level=mature`, mature pages).
   Default viewers are "everyone"; teen or mature needs an account setting or a
   guest session toggle with a confirm; enforced on the list, the page and
   `/play`.
3. A host could republish after an admin takedown, and auto-hide only ran for
   "visible" games. Separate takedown flag, publish refused (403 with a reason)
   until an admin clears it, auto-hide whatever the state, reporters told the
   real state.
4. Admin unpublish via `/api/gallery/:slug/unpublish` wrote no audit row.
   Route every admin action through the one logged path; one row each.
5. One person with several passkey accounts could auto-hide alone. Count
   reporters by device and network (trusted-proxy address), only accounts
   older than N hours or that played, rate-limit reports per device.
6. The audit hash chain had no anchor: keep the head hash in its own table,
   log it at each change, verify at boot and on an admin endpoint.
7. The served build wasn't checked against the source: record its content
   hash at publish, verify when serving, refuse and alert on mismatch.

## Acceptance

- `ci` green with a test for each fix above.
- The M2, M3 and T-29 visibility-matrix tests still pass.
- PROGRESS.md marks T-31b done and lists the fixed bugs.
