# T-06: Solo question flow that writes GameSoul.md

- Wave: 4 · Depends on: T-03, T-05 · Milestone: M1
- Allowed protected paths: (none)

## Goal

One person answers a guided flow (one question at a time, each with a
recommended default and why) and gets a valid `.buildparty/GameSoul.md` and a
chosen genre kit.

## Files

- `server/flow/`: question flow engine, adapted from Summer's brainstorm-game
  skill (one sentence first, 4 reference vibes if stuck, genre anchor, core
  loop, max 3 mechanics), then the realize questions (kit, camera, art
  style, audio mood, multiplayer shape, target).
- `server/flow/schema/gamesoul.schema.json`: GameSoul fields.
- `app/`: minimal web page that runs the flow (text only).
- `server/flow/tests/`: scripted-answer tests.

## Acceptance checks

- A scripted set of answers produces a GameSoul.md that passes the schema
  (pitch, core loop, up to 3 mechanics, tone, scope, player count,
  platforms).
- "I don't know" at any step gets the recommended default.
- Asking for a named existing game or real IP gets an original take instead.
- The chosen kit maps to an existing vendored Summer template.

## Out of scope

Groups, buddies, voting, voice, style frames (M2).
