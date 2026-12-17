# Merge queue and lane disagreements

Many lanes build at once, but there is one live game. The merge queue
(`server/mergequeue`, T-23) is the only writer of the live game folder. This
page covers how it settles **lane disagreements** (T-51): two lanes changed
the same lines.

## What it does

The spec rule (Edge cases, "Two friends ask for opposite changes"): the lane
owner wins inside their own lane; across lanes the Director asks both owners,
then the leader or a vote decides.

1. **Clean merge.** If the two changes touch the same file in separate
   places, the Director merges them and nobody is asked.
2. **Pause.** Otherwise the waiting change stops, and so does any later
   change that touches the same files (both sides wait). The rest of the
   queue keeps merging.
3. **Conflict card.** The Director posts a card on the Board in plain words:
   "Ben wants "Slower hero", Ana wants "Faster hero". Both change
   scripts/player.gd." It shows each side's demo frame when there is one,
   and marks the Director's pick with a one-line reason.
4. **Owners first.** Each owner's buddy asks its friend: yours, theirs,
   either (or the Director's merged version, when it offers one). If they
   agree, or one doesn't mind, that version is kept.
5. **Then the party's mode.** Leader mode: the leader decides (when the
   leader is one of the owners, their answer stands). Everyone mode, and
   inspire mode: a quick group vote among the members. A tie or an empty vote
   takes the Director's pick.
6. **Timeout.** A host setting, 3 minutes by default. When nobody has decided
   by then, the Director's pick applies. It is announced on the Board and
   undone with one tap.
7. **Nothing is lost.** The losing version is parked, never deleted. Its
   owner's buddy offers to rework it as a new task. Undoing a decision
   brings the parked version back through the rebase and the gates, and
   parks the version it replaces. A parked version remembers what it
   expects to replace, so if a friend changed the same file after the
   decision, the undo merges with that change or opens a new case; it never
   overwrites it. A decision counts as undone only once the restored
   version is live, so a failed undo can be tapped again. Only the
   Director's picks (timeout, no leader or vote set up) have an Undo; a
   decision by the owners, the leader or a vote does not. Restoring a
   version the game already has is refused (for example before the
   decision's winner is live).
8. **Recorded.** Every decision (clean merges too) is a `DecisionRecord`:
   who decided, why, every answer and vote, what was parked. It goes to the
   task history for the recipe page.

The old T-23 rule, "when the owners disagree the live version wins", is gone.
A change can only leave the queue as `conflict-lost` with a decision id and a
parked id. A resolver that returns "keep live" with no record sends the change
back to its worker instead.

## How it works

| Piece | File |
|---|---|
| The decision flow, the card view, undo | `server/mergequeue/src/director.ts` (`DirectorResolver`) |
| The parking lot (optional folder, survives a restart) | `server/mergequeue/src/parking.ts` (`ParkingLot`) |
| Pausing both sides, `restore()` for undo and recovery, `conflict-lost` with ids | `server/mergequeue/src/queue.ts` (`MergeQueue`) |
| The Director's pick (Opus, may write a merged version) | `server/agents/director/src/conflict.ts` (`ClaudeConflictRecommender`) |
| The Director's rules for it | `agents/director/AGENT.md`, "Lane disagreements" |
| The Board's conflict card | `app/web/party/src/components/ConflictCard.tsx` |

Wiring a party (the hooks `DirectorResolver` takes):

```ts
const director = new DirectorResolver({
  ask: (ownerId, q) => buddyOf(ownerId).askConflict(q),          // "mine" | "theirs" | "either" | "merged"
  party: () => ({ mode: board.party.mode, leaderId: board.party.leaderId, members, timeoutMs: hostSetting }),
  leaderPick: (leaderId, q) => buddyOf(leaderId).pickVersion(q),  // or the card's buttons
  vote: (q, voters) => boardVoteSession(q, voters),               // UI-3 hidden votes when merged
  recommender: new ClaudeConflictRecommender(meter),
  frames: (c) => demoFrames(c),                                   // T-08c demo frames, optional
  name: (id) => memberName(board, id),
  card: (view) => postConflictCard(view),                         // same id updates the card
  history: (record) => taskHistory.add(record),
  offerRework: (ownerId, parked) => buddyOf(ownerId).offerRework(parked),
  parking: new ParkingLot(join(dataDir, "parked", partyId)),
});
// Undo button: await director.undo(decisionId, (p) => queue.restore(p))
// Rework offer accepted: queue.restore(director.parking.recover(parkedId, "rework"))
```

Not wired into the live party server yet: `server/app/src/queue.ts` builds its
queue without a Director, so in a real party a clash still goes back to the
worker (`rework`, nothing dropped). Plugging the hooks above in belongs with
T-47's party-to-harness wiring; the buddy message type and the Board protocol
card are part of that.

## How to test it

- `make mergequeue-test`: `tests/disagreements.test.ts` (owners agree, leader
  decides, leader is an owner, everyone votes with a merged third option,
  tied vote, timeout plus one-tap undo, clean merge, parked and recovered
  after a restart, no drop without a record, both sides pause), plus the
  4-lane simulation (`tests/lanes.test.ts`) which now checks the decision
  record and the parked loser.
- `make director-test`: `tests/conflict.test.ts` (the prompt, guardrails on
  the merged version).
- `make web-test`: `tests/unit/conflict.test.tsx` (the card: owners, then
  leader, then vote; countdown; Undo).
- `make producer-test`: the spec's edge-case row test (leader mode).

All mocked. No live model run.

## Limits

- The Director's pick and the demo frames get a short window first (a
  quarter of the timeout, at most 30 s, `prepMs`). If they are late the pick
  is "keep live" with no merged option, and the owners get the rest.
- When a case closes, `ask`, `leaderPick` and `vote` get an aborted
  `AbortSignal`, so buddies can stop asking and the vote can close.
- The queue waits for a case at least the resolver's timeout plus a minute
  (`maxDecisionMs`), and at least `directorTimeoutMs` (15 min).
- A clash with two or more other lanes at once is not put to a vote: the
  change goes back to its worker on top of all of them (T-23 rule).
- A merged version from the Director is only offered for text files under
  12,000 characters, and it goes through every gate like any change.
- Votes are counted per member; a vote from someone outside the party is
  ignored.

## Borrowed from

- The three-way, separate-hunks merge is T-23's `merge3` (line LCS).
- "Owners, then leader or vote" is the spec's rule; the vote reuses the
  Board's vote session rather than a new mechanism.
- Parking instead of discarding follows how merge queues such as GitHub's
  and Mergify's handle a failed or conflicting entry: it is removed from the
  queue, the branch is kept, and its author is told.

## Decision

`docs/decisions/0051-lane-disagreements.md`.
