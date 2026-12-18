# T-51b: lane conflicts in the live party (Director + Board conflict card)

- Wave: M7 · Depends on: T-51 (PR 77) · Milestone: M7
- Allowed protected paths: (none)

## Goal

T-51 built the rules for lane disagreements (owners, then the leader or a
vote, a timeout that applies the Director's pick with undo, the loser
parked). Run them in a live party: the party server's merge queue gets the
party's Director, and the Board shows the conflict card.

## Files

- `server/app/src/conflicts.ts` (new): `PartyConflicts`, the party's
  `DirectorResolver`: owners' questions through their buddies and the card,
  the leader's pick, the conflict vote, undo through the queue, the parking
  lot and decision history per party, the rework offer.
- The registration lines in `server/app/src/agents.ts` (make it, route its
  client messages, put its cards in the session) and the `director` option
  pass-through in `server/app/src/queue.ts`.
- `packages/protocol`: additive `conflict-answer` and `conflict-undo` client
  messages and the session's `conflicts` (no version bump).
- `app/web/party/src/components/ConflictCard.tsx` (before/after lines,
  phone layout) and its mount in the Board panel.
- `docs/features/merge-queue.md` (live-party section), decision 0051b.

Stay out of (T-47): party-to-harness task queuing, the workers mode config,
the "AI building paused" notices.

## Acceptance checks (each becomes a test or CI step, written first)

In a 3-member party (real party server, real merge queue, scripted lanes,
mocked models), two lanes edit the same line:

1. the card appears for both owners (and the third friend sees it);
2. both owners agree: that version applies;
3. leader mode: the leader decides;
4. everyone mode: a vote decides;
5. timeout: the Director's pick applies and Undo brings the other back;
6. the losing change is parked and its owner can rework it (a new task);
7. all three clients converge on the same live version after the patch;
8. Playwright: the conflict card at phone size (no horizontal scroll,
   48 px buttons, screenshot).

## Out of scope

- Demo frames from T-08c (the card shows the changed lines instead; frames
  plug in through `frames`).
- The recipe page reading the decision history (gallery owner).
- A host settings screen for the timeout (env `BP_CONFLICT_TIMEOUT_MS`).
