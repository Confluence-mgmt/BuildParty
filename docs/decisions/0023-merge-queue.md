# 0023: Live merge queue for many lanes

Status: accepted (T-23). Builds on 0004 (harness), 0007 (gates), 0020 (hot
reload) and 0021 (call-outs).

## Decision

- **One queue per game, the only writer of the live game folder**
  (`server/mergequeue`, `MergeQueue`). Workers never merge themselves: with
  `HarnessOptions.submit` the harness copies a frozen base per attempt
  (`queue.copyLive`, never half way through a merge), gates the worker copy
  as before, then hands the accepted change (new bytes, base bytes, the tree
  hash it was gated on, the gate report) to the queue.
- **Rebase by content, not by git.** A change applies cleanly when every file
  it touches still has its base bytes live (or already has the new bytes). A
  file that moved is a conflict:
  - last written by another lane, or held by another lane's Board claim: the
    **Director** (`DirectorResolver`) merges both edits when they touch
    separate, non-adjacent lines (`merge3`, line LCS); otherwise it asks both
    lane owners through their buddies (mine / theirs / either). Same pick
    wins; one owner indifferent: the other's pick; disagreement, nobody
    minding or no answer in 10 min: the live version stays (players already
    have it and it passed). The losing change leaves as `conflict-lost`.
  - moved by its own lane (or no Director configured): `rework`, back to the
    worker with the new base. In the harness this is another attempt
    (outcome `queue_rework`) with that feedback.
- **Re-gate on the candidate, with a cache.** Candidate = live + change.
  The full pipeline (build, playtest, reviewer) runs on it, unless the
  candidate's tree hash (`workspace.treeHash`) equals the tree the harness
  gated (the base did not move) or an earlier round gated the same tree for
  the same task. Gates report progress (`GateInput.onGate`) for the Board.
- **Stacked batches.** Behind the head, up to `maxBatch` (4) small (6 files
  or fewer), patch-safe (T-20 would live-patch them: no restart),
  non-overlapping, cleanly applying changes stack: candidate i = live + changes
  0..i, gated in parallel (`gateConcurrency` 2). The longest passing prefix
  merges as one version and one live patch. A change that fails on top of
  the others waits for the next round (where it is the head; if its tree is
  the same, the cached failure rejects it at once).
- **One merge at a time, then live.** The prefix is written to the live
  folder as a new version (`<game>-m<n>`, never reused), then
  `LiveTarget.apply` (T-20 `LiveReload.apply` via `liveReloadTarget`). If the
  world can't take it (or apply throws), the folder goes back to the
  previous bytes, so a failed patch is never resent with later changes; a
  single change is rejected ("could not go live: ..."), a batch is retried
  one change at a time.
- **Priority and fairness.** Order: changes overtaken `maxOvertaken` (3)
  times or more first, then call-out fixes (`kind: "callout"`), then arrival
  order. Every change that settles bumps the overtaken count of each change
  that arrived earlier and is still waiting.
- **Board visibility as status lines** (`boardLines`, `outcomeLine`): one
  "merge queue" line (live version, queued, merged, not merged) and one
  `queue:<taskId>` line per task (position, state, gate in progress, batch,
  ETA = position x average round time). No protocol change: StatusLine
  already exists.

## Why not git branches and rebase

Game folders are not always their own git repo yet (0004), files are small,
and content-level checks are exact for "did someone else change what I
changed". Git can come with per-game repos (M4, T-28) behind the same queue.

## Not done here

App wiring (one queue per party game, Director/buddy `ask`, Board lines,
call-outs' `worldUpdated` from `onMerged`) waits for T-20 follow-up 1
(LiveReload in `server/app`). Cross-game merges are out of scope.
