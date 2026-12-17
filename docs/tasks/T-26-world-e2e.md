# T-26: M3 integration: three friends build live, end to end

- Wave: M3 wave 5 (alone) · Depends on: T-16, T-18 to T-25, T-20b, T-23 · Milestone: M3
- Allowed protected paths: .github/workflows/

## Goal

Prove the spec's core promise: friends inside a running world watch it
change as they ask for things, call out what's wrong, and come back tomorrow.

## Do

1. End-to-end test with 3 Playwright browser contexts (host on desktop plus
   2 friends, one at phone size), mocked models, real Godot builds:
   - create a party, then ideate, realize and approve a plan on a
     multiplayer kit (T-19);
   - "Join world": all three are in the same live world;
   - friend 1's buddy request ("make jumps higher") goes through the
     harness, the merge queue and a live patch, and all three see the
     change without leaving (asserted on the game state in every browser,
     plus screenshots);
   - friend 2 calls out an enemy; it routes to the right lane, gets fixed
     and live-patched, and their buddy says "fixed";
   - concurrent requests from 2 lanes both land;
   - restart the server: the world restores, everyone rejoins at the same
     place;
   - a playtest round produces feedback, which becomes next-sprint tasks.
   Record a video.
2. Live variant `live-world-live` (manual, under $10) with real models.
3. Fix integration bugs found; log each in `docs/debug-log.md`.
4. PROGRESS.md marks M3 done with timings (request to visible change,
   median and worst), costs and a "Needs from Mike" list.

T-20b left three gaps for this task (PROGRESS.md "Notes for the next
worker"): the kits don't register the Reload addon, the app's harness does
not use the merge queue, and web clients on the restart path need per-party
web builds. Close the ones the end-to-end proof needs.

## Acceptance checks

- `ci` green, with the e2e passing in CI (non-required if it takes over
  15 min, but it must pass on main).
- Video attached to the PR. PROGRESS.md marks M3 done.

## Out of scope

M4 wave 2 files (gallery, remix, publish safety).
