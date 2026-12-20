# Board

## What it does

The shared Board holds the party's cards (pitches, ideas, worries, add-ons,
Director cards), votes, lanes with owners, the plan, tasks by lane with gate
badges and live status lines.

## How it works

- Pure Board logic in `packages/board/src/index.ts`: actions for cards,
  votes, tie-breaks per group mode, lanes, plan, tasks, path claims, status.
  The party room applies these actions; the client's mock server uses the
  same package (`app/web/mock/`).
- Call-outs add tasks with `addTask` (unknown owner lands in a
  Director-owned "Call-outs" lane). The merge queue writes per-task status
  lines (position, gate in progress, ETA).
- Decision: [0009](../decisions/0009-m2-app-server.md).

### Hidden, timed votes (UI-3)

- `startVote(kind, options, perPerson, seconds)` opens a vote session in
  `board.vote` (kinds `pitches` and `vibes`). Picks stay in each card's
  `votes`, so the Director's tally and tie rules are unchanged.
- While a session is open, `boardView(state, viewerId)` hides every other
  member's picks on the option cards. The party room sends each member a
  patch built from their own view (`room.ts` `publish`), and buddies read the
  same redacted view, so no client or buddy narration can learn a pick
  before the reveal.
- `done` counts members who tapped "I'm done" (`vote-done`) or used all their
  picks. A session reveals when the timer ends (`endVote`), everyone
  connected is done, or the host taps Reveal (`vote-reveal`). The result
  (winner, runoff, leader-decides, no-votes) is stored on the session.
- The style vote is the Producer's art-style question, marked `hidden` with a
  `voted` count; `sessionView` hides the answers, and the host's Reveal goes
  to `RealizeSession.reveal()`.
- Client: `components/board/BoardCanvas.tsx` (three frames: Game idea,
  World, Rules; sticky cards in the poster's colour; agent avatar plus a
  one-line status on the card it works on; swipe right to pick and left to
  unpick on phone), `VoteBar.tsx` (Pick your N, timer, N of M done, I'm done,
  host Reveal now) and `StyleVote.tsx` (three large style cards, "Describe
  your own" link, crowned reveal). Reveal dots animate in seat colours; reduced
  motion turns the animation off.
- UI-10: the style reveal reads "<look> wins!". When time ran out (or the host
  revealed early) it names who didn't vote: "(Mike didn't vote, so they took
  the recommended look.)", from the answer's optional `defaulted` member ids
  (additive protocol field, filled by the Producer's `RealizeSession` and the
  mock). A host lock adds "(The host locked it in.)"; an older server that
  sends no names gets no aside, never the old "anyone who didn't vote" line.
- Decision: [0061c](../decisions/0061c-hidden-votes.md).

## How to test it

- `make packages-test`: Board unit tests at 100% line coverage.
- `make web-test`: the Board in the web client.
- `packages/board/tests/votes.test.ts`, `server/app/tests/votes.test.ts`
  (no patch leaks a pick; all three end conditions; tie rules) and
  `server/agents/director/tests/votes.test.ts`.
- `app/web/tests/e2e/votes.spec.ts`: three friends vote, the host reveals, a
  winner is crowned; the style vote; axe, 48 px taps, 360 px, reduced motion.
  Set `BP_SCREENSHOT_DIR` to write 390 px and 1440 px shots.
- Mock server hooks: `POST /mock/parties/:id/vote` and
  `POST /mock/parties/:id/style`.

## Limits

- Votes are one per member per card; no weighted votes.
- A member can still downvote (-1) during a session; only +1 picks count
  toward "Pick your N".
- The remix review's per-change votes and the other realize questions still
  show counts as they come in (out of scope for UI-3).
- Lane disagreements are not yet decided by owners or a vote: see
  [architecture](../architecture.md#lane-disagreements) (T-51).

## Borrowed from

Card and vote layout follows Summer Board and FigJam-style voting; the code is
ours. Hidden votes with a shared timer, "I'm done" and a host reveal follow
FigJam and Miro voting sessions; agents shown on the card they work on follow
Summer Board; the crowned reveal follows Jackbox-style party games.
