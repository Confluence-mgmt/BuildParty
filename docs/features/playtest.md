# Playtest

## What it does

The host freezes the game as version n and everyone plays it. Each buddy asks
"Fun 1 to 5?", "One thing to change?" and "OK to share it with the group?".
The Director turns the notes into 3 to 6 next-sprint tasks, which go through
plan approval into the harness. Version history shows play links and average
fun; the host can roll back.

## Play-first stage, fun card and save points (UI-5)

- The Stage is the game: a big **Play** (the live world) or **Play version n**
  (the frozen build during a playtest) plays on the Stage in a frame (T-26d's sandbox, decision 0065)
  with the world HUD (see [live-world.md](live-world.md)); play time ending
  takes everyone back to the party, where the fun card waits.
- **Fun card** (`PlaytestPanel` `FunCard`): "How fun was vN? 1 to 5", tag chips
  (too hard, too easy, confusing, more!), one thing to change, **Send
  feedback**, and **Say more**, which sends the score and tags with `more: true`
  and switches to the buddy, who asks "One thing to change?" in chat.
- **Save points** (`VersionHistory`, UI-1's `SavePointTimeline`): "v3 · Jumps
  higher · fun 4.0 of 5 · Ana · 8 min ago · Play v3 · Rewind here" (each
  save point keeps its own play link). `what` and `by` are
  recorded when a version is frozen. **Rewind here** (host only, not while a
  build or playtest runs) opens a confirmation that names the save points it
  undoes or brings back, that changes since the last save point go too, and a
  waiting next sprint that gets dropped, plus "Rewinding is free and keeps
  everyone's notes." Then T-16's rollback runs. Decision
  [0065](../decisions/0065-play-stage-save-points.md).

UI-9: under the save points the host gets **Publish to the gallery**
(`data-testid="publish-game"`, a link to `/me/publish?game=<slug>`; not for
Roblox games, which publish from their own card). Friends don't see it.

## How it works

- `server/agents/feedback/src/`: `playtest.ts` (freeze: a git commit and tag
  `bp-v<n>`, build served at `/play/<slug>--v<n>/`), `store.ts` (notes in
  `data/playtests/<slug>.json`), `sprint.ts` (clustering, Opus with a keyword
  fallback; `RealizeSession.nextSprint`), `versions.ts` (history, host-only
  rollback as one new revert commit).
- Decision: [0016](../decisions/0016-playtest-feedback.md).

## How to test it

- `make feedback-test`; the three-browser `make party-e2e` runs a playtest, a
  next sprint and a rollback.
- UI-5: `app/web/tests/e2e/play.spec.ts` (mock server, in `make web-test`):
  rate a session with tags, Say more, rewind to a save point through the
  confirmation, a world toast's Undo; unit tests in
  `app/web/tests/unit/playtest.test.tsx` and `play.test.tsx`.

## Limits

- UI-5: a world toast's Undo rewinds to the latest save point (everything
  since it goes), not one change; per-change undo is a follow-up.
- UI-5: "Say more" stores the score and tags at once; if time runs out before
  the chat answer, the note has the score and tags and no words.

- Play time is host-set (default 5 min); no async playtests between sessions.

## Borrowed from

Our own design; git tags give the version history for free.

UI-5 (spec row 8): play first and react second with chat beside the live
preview ([Rosebud](https://rosebud.ai/tutorial)); a big Play in the centre
(Moonlake); save points with "Rollback to here" ([Replit checkpoints](https://docs.replit.com/core-concepts/agent/checkpoints-and-rollbacks)),
Spawn's "Go back to this" wording; Lovable's revert confirmation.
