# 0065: play-first stage, save points and world toasts (UI-5)

Status: accepted (UI-5, M6 wave 2; hybrid UI spec v1 rows 8 and 9).
Reversible: client-only screens plus three optional protocol fields.

## What we chose

- **The game is the Stage.** "Play" (the live world) and "Play version n" (a
  playtest's frozen build) play on the Stage in a frame, full-bleed on
  phones, with a thin HUD (friends in seat colours, who is building now). The
  desktop phase bar collapses to "Back to party". One `PlayProvider` per party
  screen holds what is playing and the rewind confirmation.
- **Fun card = T-16 data plus tags.** The `playtest` message gains optional
  `tags` (`too-hard`, `too-easy`, `confusing`, `more`) and `more`. Tags are
  stored on the note and read by the Director (as words). `more: true` ("Say
  more") keeps the score and tags and moves the buddy to "One thing to
  change?" in chat, so the hand-off loses nothing and the note still goes
  through the buddy's OK-to-share step.
- **Save points need "what" and "who".** Each version records `by` (who
  started the playtest) and `what` (titles of Board tasks done since the
  version before) when it is frozen; the session carries both as optional
  fields. Older saves read "First version" / "Played again" and "The group".
- **Undo on a world toast rewinds to the latest save point**, through the
  same confirmation as "Rewind here". There is no per-change undo in the merge
  queue yet, so Undo honestly says it goes back to the save point and that
  changes since it go too. Shown only to the host when the server would take
  a rollback (no build, playtest or running call-out fix).
- **"Rewinding is free and keeps everyone's notes" is shown** because it is
  true: a rollback is a git commit with no model call and no building, and
  notes live outside the game's repo (tested in `server/agents/feedback`).
  The confirmation also says when a waiting next sprint is dropped.
- **No protocol bump.** The three fields are optional and additive (like
  T-20b's `world` message); older servers drop unknown keys.

- **The Stage frame is not sandboxed yet.** Call-outs and fresh world
  tickets reach the page by `postMessage`, and today the page takes them only
  from same-origin frames. T-26d (PR 88, open) moves builds to a sandboxed,
  opaque origin and teaches the page to accept such frames; when it lands, the
  Stage frame gets `sandbox="allow-scripts allow-pointer-lock"` like its "Play
  here" frame.
- **The toast shows the world's version** (`v2+1`: base plus live patches),
  not a save point number: live changes are not save points until a playtest
  freezes them.

## Why

Spec principle 1 ("the game is the hero") and 8 ("save points, not
versions"): friends play first and react second, and rewinding must feel
safe, which needs plain words for what a save point holds and what a rewind
undoes.

## Alternatives

- Per-change Undo through the merge queue (T-51's parked versions): exact, but
  a server change outside UI-5's scope. Proposed as a follow-up.
- Derive "what changed" in the client: tasks carry no timestamps, so the
  server records it at freeze time instead.
