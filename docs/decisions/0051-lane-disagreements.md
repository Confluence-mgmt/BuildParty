# 0051: Lane disagreements: owners, then leader or vote

Status: accepted (T-51). Replaces the "live version wins" part of 0023.

## Context

The spec says that when two lanes change the same thing, the Director asks
both owners, then the leader or a vote decides. T-23 shipped a simpler rule:
when the owners disagree, nobody minds or nobody answers, the live version
stays. That silently dropped a friend's change.

## Decision

- **Order:** clean merge (no one asked) → both owners through their buddies
  → leader mode: the leader; everyone or inspire mode: a quick group vote →
  timeout (host setting, default 3 min): the Director's pick.
- **The Director's pick** comes from Opus (`ClaudeConflictRecommender`). It
  may write a merged version, offered as a third option to owners, leader
  and voters. With no model, or if it fails, the pick is "keep live".
- **Leader is an owner:** their own answer counts as the leader's decision.
- **Ties and empty votes** take the Director's pick.
- **Timeout and Director picks are undoable** with one tap. Undo sends the
  parked version back through the queue (`MergeQueue.restore`, full rebase
  and gates, against the bytes it expects to replace, so a later friend's
  edit is merged or decided again, never overwritten). It counts as undone
  only once live, and parks the version it replaces.
- **Friends keep the time:** the Director's pick and frames get a short
  window (a quarter of the timeout, at most 30 s) before the owners are
  asked. Decision and card ids are unique across restarts.
- **Losers are parked, never deleted** (`ParkingLot`, optional folder so a
  restart keeps them). The losing owner's buddy is offered a rework.
- **Both sides pause:** while a case is open, any queued change touching its
  files waits too.
- **No drop without a record:** `conflict-lost` carries `decisionId` and
  `parkedId`. A resolver result with no record sends the change back to its
  worker.

## Consequences

- `Outcome` `conflict-lost` has two new required fields; the only consumer
  outside the queue (`server/app/src/queue.ts`) reads `status` and `reason`
  only.
- The live party server is not wired to the Director yet (it never was):
  that is part of T-47's wiring. See `docs/features/merge-queue.md`.
