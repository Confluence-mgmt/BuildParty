# 0023: Live merge queue for many lanes

Status: accepted (T-23). The owner-disagreement rule is replaced by 0051 (T-51). Builds on 0004 (harness), 0007 (gates), 0020 (hot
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
  file that moved is a conflict, attributed per file to its last merged
  writer, or (only for files no merge wrote, e.g. edited outside the queue)
  to another lane's Board claim:
  - moved by its own lane, by an unknown hand, or by two or more other
    lanes (no single pair to ask; "change wins" would overwrite a lane that
    was never asked): `rework`, back to the worker with the new base. In the
    harness this is another attempt (outcome `queue_rework`) with that
    feedback.
  - moved by exactly one other lane: the **Director** (`DirectorResolver`)
    merges both edits when they touch separate, non-adjacent lines (`merge3`,
    line LCS); otherwise it asks both lane owners through their buddies
    (mine / theirs / either; a claim's owner comes from the claim or
    `laneOwner`). Same pick wins; one owner indifferent: the other's pick;
    disagreement, nobody minding or no answer in 10 min: the live version
    stays (players already have it and it passed). The losing change leaves
    as `conflict-lost`.
  - A Director case runs in the background: the item waits aside and the
    rest of the queue keeps merging. Its decision is reused while the moved
    files still hold the bytes the Director saw (so a retried batch does not
    ask again); a case with no decision in `directorTimeoutMs` (15 min) goes
    back to the worker.
- **Re-gate on the candidate, with a cache.** Candidate = live + change.
  The full pipeline (build, playtest, reviewer) runs on it, unless the
  candidate's tree hash (`workspace.treeHash`) equals the tree the harness
  gated (the base did not move) or an earlier round gated the same tree for
  the same task. Only passes and build failures are cached (a playtest or
  reviewer failure may be a one-off); a gate that throws fails only its own
  candidate. Gates report progress (`GateInput.onGate`) for the Board.
- **Stacked batches.** Behind the head, up to `maxBatch` (4) small (6 files
  or fewer), patch-safe (T-20 would live-patch them: no restart),
  non-overlapping, cleanly applying changes stack: candidate i = live + changes
  0..i, gated in parallel (`gateConcurrency` 2). The longest passing prefix
  merges as one version and one live patch. A change that fails on top of
  the others waits for the next round (where it is the head; if its tree is
  the same, the cached failure rejects it at once).
- **One merge at a time, then live.** The prefix is written to the live
  folder as a new version (`<game>-m<n>`, never reused), then
  `LiveTarget.apply` (T-20 `LiveReload.apply` via `liveReloadTarget`), all
  under one lock that `copyLive` waits for, so a worker never starts from a
  version that is then undone. Every path is checked (normalized, inside the
  game, no symlinked folder) before any byte is written. If the
  world can't take it (or apply throws), the folder goes back to the
  previous bytes, so a failed patch is never resent with later changes; a
  single change is rejected ("could not go live: ..."), a batch is retried
  one change at a time.
- **Priority and fairness.** Order: changes overtaken `maxOvertaken` (3)
  times or more first, then call-out fixes (`kind: "callout"`), then arrival
  order. Every merge bumps the overtaken count of each change that arrived
  earlier and is still waiting (rejections and reworks don't count).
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
