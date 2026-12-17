# T-26b: game processes never see app secrets, plus four small fixes

- Wave: M3/M4 wave 4d (alongside T-33) · Depends on: T-26 (PR 54), T-24d (PR 66) · Milestone: M3 follow-up
- Allowed protected paths: none
- Source: spot-check of PR 54 and PR 64 (main @ 56d082f).

## Goal

Party games are written by AI workers from friends' chat and call-out text.
Nothing a party game runs may read the app's secrets (ANTHROPIC_API_KEY,
BP_TICKET_KEY, Cloudflare and R2 keys) or mint tickets.

## Do

1. One `godotEnv(extra)` helper builds an allowlisted environment for every
   Godot spawn: `PATH`, `HOME` (a per-run temp dir), `XDG_*` in that temp dir, and
   the BP_GAME_* values the game needs. Nothing else. The game server
   (`server/gamehost/src/local.ts`), the per-party web export
   (`server/app/src/live.ts` exportWeb) and the queue's parse gate
   (`server/app/src/queue.ts` godotRun) all use it. A test fails when any
   spawn or execFile of Godot passes `process.env`.
2. The game server never gets BP_TICKET_KEY. It gets a per-world derived
   verification key (HMAC subkey per party); world tickets for that party are
   signed with the subkey.
3. A party game whose project.godot enables `[editor_plugins]`, or that has
   `@tool` scripts outside the vetted kit addons, is refused before import or
   export with a clear gate failure the buddy can explain.
4. Invite text is Discord-safe: host name and every user field escaped,
   @everyone / @here / <@...> neutralised, `[ ] ( )` escaped.
5. `world_probe.gd` reports every hero and critter instance; the e2e requires
   all of them to match.
6. The world e2e retries a call-out only when nothing was sent; a sent
   call-out with no sheet fails. `calloutIsOurs` drops are counted and an
   unexpected drop fails the test.
7. The live-patch step asserts the base version friends joined on is
   unchanged.

## Acceptance checks

- [x] Real Godot: a party game that prints OS.get_environment for each secret
      name sees empty values in the game server, web export and parse gate.
- [x] A project enabling an editor plugin is refused before import.
- [x] A @tool script outside the vetted paths is refused.
- [x] The godotEnv lint catches a raw process.env spawn.
- [x] The game server's env has no BP_TICKET_KEY; a ticket signed with the
      main key for another party is refused by the world.
- [x] A host named "@everyone" and a pitch titled [click](https://evil)
      render inert in the invite text.
- [x] One mismatched hero or critter instance fails the probe check.
- [x] Call-out retry only when unsent; drops counted; base unchanged after
      live patch.
- [x] `ci` green; PROGRESS.md closes the spot-check items, logs the
      follow-up (rotate the /party-worlds key on member removal) and marks
      T-26b done.

## Out of scope

- Process isolation (own OS user or namespaces) for game servers and editor
  runs: without it a game can still read the party server's `/proc` environ
  or its SQLite file (found in review). Proposed as T-26c.

- Rotating the /party-worlds key on member removal (follow-up).
- T-33's M4 e2e files.
