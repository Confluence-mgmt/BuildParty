# 0051c: Conflict edge cases (undoable default picks, ownerless sides, restart)

Status: accepted (T-51c). Builds on 0051 and 0051b. Closes gaps 1-3, 6, 7
of the PR 77 spot-check and T-51b follow-up 6.

## Context

The spec promises: owners decide, else the leader or a vote, else the
Director's pick, which one tap undoes. PR 77 recorded empty votes, ties and
"neither minded" as the group's choice (no Undo), counted a side with no
owner as agreeing, kept decisions only in memory, crashed on a corrupt
parked file, and could offer two reworks for a late "keep live" decision.

## Decision

- **A default pick is the Director's.** No votes, a tie, nobody minded:
  `by: director`, `undoable: true` (timeout stays `by: timeout`). A tie is
  still broken by the Director's pick when it is among the tied.
- **No owner is not consent.** A side with no owner or owner `director` is
  `unowned`: the other owner's "mine" (or "mix") goes to the leader or a
  vote; their "theirs" decides; "either" is the Director's pick. Both sides
  unowned: the Director's pick (nobody has a say), undoable.
- **The decision log is the journal.** `decisions.jsonl` keeps decision
  records plus `case-open` / `case-decided` / `case-closed` events; case
  files live in the parking lot (`cases/<cardId>.json`, base64 like parked
  versions) because the log should stay small text. Replay on start: last
  record per id wins. Open cases resume after the Board is attached (owners
  must be known), on the same deadline. A decided-but-not-live case is
  re-applied through `queue.restore` because the queue's in-memory entry is
  gone after a restart.
- **The queue tells the resolver when it gives up** (an `AbortSignal` on
  `resolve`), instead of the resolver guessing from a late `settled`. The
  case closes at once and its record is withdrawn: one rework (the queue's)
  and no buddy offer. `offer()` is idempotent per decision id as a guard.
- **Closing unrefs, it does not cancel.** The game's queue outlives a
  party's agents and still waits for an open case, so a case keeps its
  timeout while the process lives; its own timers are unref'd so they
  never hold the process (the queue's wait stays ref'd until `games.close`;
  a signal stop exits through `process.exit`), and the journal reopens the
  case on restart.
- **A restarted decision waits for the game's queue** (made lazily on the
  party's first build) up to 10 minutes; any outcome but live or a new
  case's loss is "failed", which parks the change for its owner, because
  after a restart no worker holds it any more.
- **A dropped Undo stays dropped across a restart:** leaving the
  20-decision window rewrites the record as not undoable; reload adopts
  only undoable decisions among the newest 20 records.
- **One owner per case in a process.** A room recreated in the same process
  makes a new party on the same folder while the closed one's case still
  runs; a per-folder registry keeps the new party from reopening it, and
  the late decision is handed over. Parked ids are never reused across lots.
- **A closed party keeps its open questions** (T-51b cleared them) and,
  while a newer open party runs its folder, speaks through it: that room
  shows the card, takes the answers and departures, and gets the notice,
  the rework offer and Undo (spot-check of PR 89, gap C). With no newer
  room the case ends on its timeout; close still never decides for anyone.
- **Corrupt files are moved aside, not deleted.** Justification: a torn
  file may still hold a friend's work worth recovering by hand; deleting
  loses it and throwing takes the party's resolver down.

## Not done

A side with no owner against an owner's "either", or two sides with no
owner, takes the Director's undoable pick rather than a leader or vote:
nobody with a stake objects, and one tap reverses it.

Owner answers given before a restart are not replayed (asked again with the
time left: simpler and the friends see the card again anyway). Recipe page
reading the log stays T-51b follow-up 1.
