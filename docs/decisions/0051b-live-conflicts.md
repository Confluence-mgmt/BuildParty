# 0051b: Lane conflicts in the live party

Status: accepted (T-51b). Builds on 0051 (the rules) and 0023 (the queue is
the game folder's only writer).

## Context

T-51 built `DirectorResolver` but the party server made its merge queue
without one, so a real clash still went back to the worker. The live party
needed: a Director per party, a way to ask owners and the leader, a vote, a
card on every friend's Board, Undo, parking that survives a restart, and a
record of each decision.

## Decision

- **One `PartyConflicts` per party** (`server/app/src/conflicts.ts`), made by
  `PartyAgents` and passed to `queuedRunner` as `director`. The game's queue
  outlives a party's agents, so it always calls the newest owner party's
  Director.
- **Questions go through the friend's own buddy** (`buddy-say`), answers
  through the card (`conflict-pick`) or chat keywords (mine, theirs, either,
  mix, a friend's name). No model call to read the answer: a card tap is the
  main path and keywords are cheap and predictable.
- **The card is session state, not Board state.** The protocol gets an
  additive `ConflictCard` in `Session.conflicts` plus `conflict-pick` and
  `conflict-undo`. It is rebuilt by the server (not saved in the Board's
  event log), like call-outs. No protocol version bump: T-50 takes version 4
  at the same time, and these are additive.
- **Hidden votes:** the session shows who voted, never what, until the
  decision (UI-3's hidden votes are not merged; this does the server side).
  The vote closes when all members voted, after 60 s, or 1 s before the
  timeout.
- **Who can Undo:** either owner, the host or the leader. Only the Director's
  picks (timeout, no rules) are undoable (0051).
- **History lives in the party's data folder** (`conflicts/<partyId>/
  decisions.jsonl` beside `parked/`), not in the game's `.buildparty/`,
  because only the merge queue writes the game folder. The recipe page
  reading it is a follow-up.
- **Rework is a call-out** from the losing owner (T-21's confirm-then-task
  path), so T-47's task queuing stays untouched.
- **Before/after is each side's changed lines** until T-08c demo frames are
  wired through the `frames` hook.
- **Final only when live:** a decision that keeps the waiting change (or a
  merge) is announced, recorded and offered as a rework only once the queue
  reports that change live; if its gates refuse it, the record says
  `failed`, the live version stays, and the change's own owner gets the
  rework offer (`DirectorResolver` option `untilLive`, off for T-51's
  direct users).
- **Withdrawn, not failed:** a kept change that leaves the queue another way
  (replaced by a newer change for the same task, sent back for rework, its
  files changed again, or decided after the queue stopped waiting) settles
  as `withdrawn`: recorded, live version recovered, no notice and no rework
  offer (its worker already redoes it). The queue settles each decision by
  its id with the Director that made it, even after a new party took the
  game over (`directorFor` in `server/app/src/queue.ts`).
- **Timeout:** `BP_CONFLICT_TIMEOUT_MS` (default 3 min); a host control in
  the app is a follow-up.

## Consequences

- Real parties never silently rework a clash any more; every clash has a
  card, a decision record and a parked loser.
- Parties on live models spend a little Opus on each real clash (3% of the
  party's usage cap, at least $0.50), on the party's meter.
- A clash with two or more lanes at once still goes back to the worker
  (0051).
