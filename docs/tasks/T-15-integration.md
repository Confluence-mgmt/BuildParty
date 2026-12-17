# T-15: wire M2 together, with a three-friend end-to-end test

- Wave: M2 wave 4 (alone) · Depends on: T-10, T-11, T-12, T-13, T-14, T-17 · Milestone: M2
- Allowed protected paths: .github/workflows/

## Goal

The whole group flow works through the real server and the real UI: three
friends, each with a buddy, go from hello to an approved plan to a play link.

## Files

- `packages/protocol` (version 2: typed card links, `welcome`, `session`,
  realize votes, plan rejection, the host's skip) and `docs/protocol.md`
- `server/app/` (agents wired into the PartyRoom, buddy memory in SQLite,
  build to a play link), `server/agents/*` (fixes below), `server/flow`
  (party mode for the scope guard)
- `app/web/` (real server, phase banner, realize votes, style options, lane
  claiming, plan approval, task status with gate badges, play link, mode at
  creation) and the three-browser end-to-end test
- `.github/workflows/ci.yml` (the e2e job in the `ci` gate),
  `.github/workflows/harness-live.yml` (suites `buddy`, `director`,
  `producer`, `party`)
- `docs/decisions/0015-m2-wiring.md`, `docs/PROGRESS.md`

## Do

1. Server: replace the stub BuddyGateway with T-12's buddies; attach the
   Director (T-13) and Producer (T-14) to room events; persist buddy memory
   in SQLite.
2. Client: switch `app/web` from the mock to the real server; phase banner,
   vote UI for realize questions, style options, lane claiming, plan approval
   screen, live task status with gate badges, the play link when the build
   is ready.
3. Mode UX: the host picks the mode at party creation and can change it in
   the lobby.
4. `harness-live.yml`: `buddy` and `director` suites (plus `producer`).
5. End-to-end Playwright test against the real server with 3 browser
   contexts (host plus 2 friends) and mocked models: join by link, each
   friend chats and pitches, merge and vote, GameSoul, realize votes, lanes
   claimed, plan approved, the harness runs on a kit (dry run), all three see
   a play link (served by the party server). Video and screenshots.
6. A live variant (manual suite `party`, under $5) with real models and 3
   scripted friends.
7. Fixes from the PR 14/15 spot-check: the buddy tested against a real
   PartyRoom; `suite: buddy`; inside a party, the T-06 guard no longer holds
   back "co-op" and "multiplayer" pitches (solo flow keeps it); the
   per-friend buddy cap comes from the host's party budget (with a floor);
   typed card refs in the protocol (additive, version bump), existing uses
   migrated.
8. PROGRESS.md: M2 done when the e2e passes, with the list of what needs
   Mike.

## Acceptance checks (each becomes a test or CI step, written first)

- `ci` green, including the 3-context e2e (`party-e2e` job).
- The PR has a video or screenshots of the full flow on phone size and
  desktop.
- Protocol tests: typed links validate, old string refs and version 1
  messages still replay from saved parties.
- Flow test: a co-op pitch is kept in a party flow and parked in a solo flow.
- Buddy test against a real PartyRoom (server/app tests).
- Buddy cap test: derived from `budgetUsd` and the member count, never under
  the floor.
- PROGRESS.md marks M2 done, with a list of what needs Mike.

## Out of scope

Live world and netcode (M3), call-outs, the playtest feedback loop (T-16),
a real Godot build inside the CI e2e (the dry harness proves the wiring; the
`party` live suite and the studio workflow build for real).
