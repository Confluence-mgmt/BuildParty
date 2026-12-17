# T-51: lane disagreements follow the spec (owners, then leader or vote)

Repo: Confluence-mgmt/BuildParty ONLY. Set BP_TASK=T-51. Allowed protected paths: none.
Start now. Runs alongside T-47; stay off the party-to-harness wiring it owns.

Files you own:

- the conflict-resolution part of server/mergequeue/ (T-23)
- the director's conflict prompt
- the Board conflict card UI (one component)
- tests
- docs/features/merge-queue.md

## Problem

The spec says that when two lanes touch the same thing, the owners are asked, and then the leader or a group vote decides. The current build resolves it by "the live version wins". That silently drops a friend's change.

## Do

1. When the merge queue detects a conflict between lanes (same file or node, from claims and the diff), it pauses both items. It does not resolve the conflict automatically unless the changes merge cleanly with no overlap.
2. The Director posts a conflict card on the Board: plain-language "A wants X, B wants Y", with before and after thumbnails or demo frames when available. Each owner's buddy asks its friend.
   - If both owners agree, apply their choice.
   - Otherwise decide by party mode: in leader mode the leader decides; in everyone mode there's a quick group vote (reuse the vote session, with UI-3's hidden votes if merged). The Director may offer a merged version as a third option.
3. Timeout (host setting, default 3 min): the Director's recommendation applies, it is clearly announced, and it is reversible with one tap (rollback).
4. The losing change is parked, never deleted. The losing owner's buddy offers to rework it as a new task.
5. Log every decision in the task history for the recipe page.

## Tests (mocked models)

- Owners agree.
- Owners disagree in leader mode, so the leader decides.
- Owners disagree in everyone mode, so there's a vote.
- Timeout, so the recommendation applies and can be undone.
- A clean merge with no overlap applies without asking.
- The losing change is parked and can be recovered.
- The old "live version wins" path is gone: a test asserts that no change is dropped without a decision record.

## Done when

- `ci` is green, with the T-23 4-lane simulation updated and passing.
- docs/features/merge-queue.md is updated. PROGRESS.md marks T-51 done.

## Out of scope (left for other tasks)

- Wiring the resolver into the live party server (`server/app/src/queue.ts`,
  the buddies, the Board protocol): that is T-47's party-to-harness wiring.
  T-51 ships the resolver, its hooks, the conflict card component and the
  docs page that says exactly what to plug in.
