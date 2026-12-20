# 0061c: hidden, timed vote sessions

Status: accepted (UI-3). Reversible: a session is one optional field on the
Board state; without one, votes behave as before.

## What we chose

- **Picks stay on the cards.** A vote session (`board.vote`) only adds the
  timer, the cap, who is done and the result. The Director's tally and the
  tie rules from T-09 and T-13 do not change.
- **Hide by view, not by storage.** `boardView(state, viewer)` keeps only the
  viewer's own picks on the option cards while a session is open. The party
  room diffs each member's own before and after views, so the JSON patches
  can't leak a pick. Patches share one sequence number (an empty patch still
  counts), so reconnect and resync work as before. Buddies read the same
  view, so a buddy can't narrate a friend's pick.
- **Three ways to end.** The timer (`endVote`, driven by the Director's
  clock), everyone connected done, or the host's Reveal. "Done" means tapped
  "I'm done" or used every pick; after "I'm done", picks are final.
- **The style vote reuses the realize question.** The Producer's art-style
  question gets `hidden` and a `voted` count; `sessionView` strips the
  answers until it settles, and the host's Reveal settles it like a timeout.
- **Protocol 5.** New messages `vote-done` and `vote-reveal` and the
  `VoteSession` type. Version 4 is left for T-50 (voice, PR 76).

## Why

The hybrid UI spec (rows 4 and 5) asks for votes that stay hidden until a
shared reveal so the first voter doesn't sway the rest; this is the gap
between us and Summer Board.

## Costs

Per-member patches cost one diff per member per change while a vote is open
(at most six members). Old clients that ignore `board.vote` still see their
own picks and the result.
