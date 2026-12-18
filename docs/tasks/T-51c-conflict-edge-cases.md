# T-51c: conflict-card edge cases (PR 77 gaps)

- Wave: M7 · Depends on: T-51 (PR 77), T-51b (PR 89) · Milestone: M7
- Allowed protected paths: (none)

## Goal

Close the gaps the spot-check of PR 77 found
(`build-process/spot-checks/pr77-pr86.md`, gaps 1-3, 6, 7; probes P2, P4),
so a lane disagreement always keeps the spec's promise: owners decide, else
the leader or a vote, else the Director's pick, which one tap undoes.

## Do

1. **Default picks are undoable.** Zero votes, a tied vote, "nobody
   minded" and a timeout are recorded `by: director` (timeout keeps
   `by: timeout`), with a `why` that says so, and `undoable: true`.
2. **No owner means ask the next level.** A side with no owner (or owned
   by the Director) is not consent: the other owner's "mine" alone does
   not win; the leader or a vote decides. Test: a Board-claim lane with no
   laneOwner.
3. **Decisions survive a restart.** On party start, reload open cases and
   undoable decisions from `conflicts/<party>/decisions.jsonl`, rebuild the
   parking links, restore the Board cards. Open cases restart with the time
   left (or time out at once).
4. **Small fixes:** a corrupt parking file is moved aside and logged; fix
   the test count in `docs/progress/T-51.md`; a late "keep live" decision
   sends exactly one rework offer (T-51b follow-up 6); abandon-on-close
   leaves no timer of the party's own holding the process.

## Files

- `server/mergequeue/src/director.ts`, `server/mergequeue/src/parking.ts`,
  `server/mergequeue/src/types.ts` (record fields), one line in
  `server/mergequeue/src/queue.ts` (tell the resolver a "keep live"
  decision took effect), their tests.
- The reload path in `server/app/src/conflicts.ts` and its tests.
- `docs/features/merge-queue.md` (disagreements), decision 0051c,
  `docs/progress/T-51c.md`.

Stay out of: the party-to-harness wiring (T-47), the Board card UI.

## Acceptance checks (each one a test)

- P2 (nobody votes): `by: director`, `undoable: true`, undo brings back
  the other version. A tie and "nobody minded" the same.
- An ownerless side against an owner who says "mine" goes to the leader
  or a vote, never won alone.
- P4: restart mid-case and after a decision: undo still works; the open
  case finishes with the right time left (or at once when it has passed).
- A corrupt parking file does not stop the resolver.
- A late "keep live" decision produces exactly one rework offer.
- Closing the party leaves no timer holding the process (node exits with
  an open case; the case reopens on restart).

## Out of scope

Recipe page reading decisions.jsonl, host timeout control, card restyle
(T-51b follow-ups 1, 3, 5).
