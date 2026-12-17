# Director agent (T-13)

The party's Director: runs the ideate phase for the whole group, in every
group mode, and writes the group's `GameSoul.md`. Role and rules:
[`agents/director/AGENT.md`](../../../agents/director/AGENT.md). Why it works
this way: [decision 0013](../../../docs/decisions/0013-director.md).

## Use

```ts
import { ClaudeDirectorModel, Director } from "./src/index.ts";

const director = new Director({ gamesRoot: "games", model: new ClaudeDirectorModel() });
director.attach(link); // T-10's PartyLink: board(), act(name, input)
// After every accepted Board action (members', buddies' and the Director's own):
await director.onBoardEvents(events);
// The host (or the leader) ends a wait now:
await director.skip(memberId);
```

- No model: the built-in merge, pitches and wording (`src/merge.ts`).
- `onDone(result)` fires once GameSoul.md is written and the party is in
  realize (`result.slug`, `result.gameDir`); T-14's Producer takes it from there.
- Waits (pitches, votes, the leader's review) end on their own after
  `DEFAULT_TIMEOUTS`, or on `skip`.

## Modes

| Mode | Flow |
|---|---|
| everyone | wait for every connected member's pitch, post overlap and conflict lines (`idea` cards by `director`), 2 or 3 `merged` cards, vote, `tally`, runoff on a tie |
| leader | the leader's pitch is the base; other members' pitches and ideas, and a fix card per objection, are suggestions; the leader's +1 takes, -1 passes; one merged card |
| inspire | 4 vibe chips (`idea` cards with a `vibe` link), vote, 3 `pitch` cards, vote with runoff |

## Files

- `src/director.ts` the stage machine, driven by Board events
- `src/merge.ts` built-in clustering, conflict lines, merges, inspire pitches, checks on model answers
- `src/soul.ts` winner to T-06 answers, then T-06's `buildOutputs` and `writeOutputs`
- `src/model.ts` Opus (`claude-opus-5-5`), spend meter (default cap $1 per party)
- `src/fake.ts` scripted model for tests
- `tests/scenarios.test.ts` every mode with 3 members (`make director-test`)
- `tests/units.test.ts` guardrails, merging, metering
- `tests/live/` real Opus, under $2 (`make director-live`)
