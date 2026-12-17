# server/mergequeue: the live merge queue (T-23)

Many lanes, one live game. Decision: `docs/decisions/0023-merge-queue.md`.

```ts
import { DirectorResolver, harnessSubmit, liveReloadTarget, MergeQueue, boardLines, outcomeLine } from "../mergequeue/src/index.ts";

const queue = new MergeQueue({
  game: gameSlug,
  liveDir: gameDir,                    // the queue is its only writer
  liveVersion: "v1",
  workDir: "/data/mergequeue/<party>",
  gates: new GatePipeline(...),        // T-07
  live: liveReloadTarget(lr, partyId), // T-20
  director: new DirectorResolver({ ask: (ownerId, q) => buddyOf(ownerId).ask(q.text) }),
  claims: () => board.claims,
  onView: (v) => boardLines(v).forEach(postStatusLine),
  onOutcome: (change, o) => postStatusLine(outcomeLine(change, o)),
  onMerged: () => agents.callouts.worldUpdated(),   // T-21
});

// each lane task
runHarness({ gameDir, task, taskId, submit: harnessSubmit(queue, { taskId, laneId, ownerId, kind: "feature" }) }, deps);
```

| File | What |
|---|---|
| `src/queue.ts` | `MergeQueue`: order, rebase, Director, stacked candidates, gate cache, merge, live, fairness |
| `src/director.ts` | `DirectorResolver` (T-51): merge compatible edits, else a conflict card, both owners, then the leader or a vote; timeout applies the Director's pick with one-tap undo |
| `src/parking.ts` | `ParkingLot`: losing versions are parked, never deleted |
| `src/merge3.ts` | Line-based three-way merge (separate, non-adjacent hunks only) |
| `src/board.ts` | Queue state as Board status lines |
| `src/adapters.ts` | `harnessSubmit` (HarnessOptions.submit) and `liveReloadTarget` (T-20) |

## Tests

`make mergequeue-test`:

- `tests/queue.test.ts`: merge3, one change end to end with Board lines,
  gate cache, a stacked batch with a change that only fails on top of the
  others, call-outs first plus fairness, Director (asks both owners; merges
  compatible edits), same-lane rework, a live step that fails or throws.
- `tests/disagreements.test.ts` (T-51): owners agree, leader decides,
  everyone votes (merged third option), tie, timeout and undo, clean merge,
  parked and recovered, no drop without a decision record, both sides pause.
  How it works: `docs/features/merge-queue.md`.
- `tests/lanes.test.ts`: 4 lanes x 3 tasks through the real `runHarness`
  (fake lead and workers), gates with a real "still builds" rule, a fake
  world with 4 clients; a harness rework round.
- `tests/godot/lanes.test.ts`: the same 12 changes on the platformer kit
  with real Godot: the real game host and LiveReload, 2 headless friends,
  a Godot parse check as the build gate, every merge converged, Ana's speed
  measured in the running world, a late rendered friend for a screenshot.
  Writes `build/mergequeue/throughput.json`.
