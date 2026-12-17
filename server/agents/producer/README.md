# server/agents/producer: realize together (T-14)

After the group picks an idea, the party answers T-06's realize questions
together, votes a look from the Art Director's three options, gets lanes and
a plan from the Producer, claims lanes, approves the plan, and the plan goes
to the studio harness one lane task at a time. Prompts:
`agents/producer/AGENT.md`, `agents/art-director/AGENT.md`. Decisions:
`docs/decisions/0014-realize-together.md`.

```ts
import { RealizeSession, cliHarnessRunner, ClaudeArtDirectorModel, ClaudeProducerModel, SpendMeter } from "./src/index.ts";

const s = new RealizeSession({
  link,                                  // T-10's PartyLink: board(), say(), act()
  gameDir: "/repo/games/glow-caves", game: "games/glow-caves",
  ideate: { pitch: winningCard.oneLine }, // from the Director (T-13)
  interests: { m1: "drawing", m2: "music" },
  artDirector: new ClaudeArtDirectorModel(meter, client), producer: new ClaudeProducerModel(meter, client),
  harness: { runner: cliHarnessRunner({ fake: true }), outDir: "build/realize" },
});
await s.start();                // ideate answers into T-06's flow, first realize vote opens
await s.vote("m2", "b");        // a letter, an option id, own words, or "ok"
await s.lock("m1", "ok");       // host (or leader) settles the open question
await s.tick();                 // every second: past the deadline, non-voters take the default
s.claim("m3", "art");           // packages/board claimLane; a taken lane is a friendly conflict
await s.onMemberLeft("m2", lanesToDirector);
await s.approve("m1");          // host / leader / majority, by mode
await s.reject("m1", "more caves"); // the Producer writes the next revision
await s.build();                // one harness run per task, Board status and StatusLines
```

Without models (or past the $1 per-party cap) everything still works: the
Art Director offers T-06's three presets for the kit, and the Producer splits
T-06's own plan into lanes by rule.

## Files

| File | What |
|---|---|
| `src/realize.ts` | `RealizeSession`: group votes, files, lanes, approval, revisions; `settleVotes` |
| `src/art-director.ts` | `ArtDirector` (3 options, style bible), `ClaudeArtDirectorModel` (Sonnet), `StyleFrameProvider` stub |
| `src/producer.ts` | `Producer` (lanes, owners, plan, revisions), `ClaudeProducerModel` (Opus), party plan schema |
| `src/adapter.ts` | `HarnessAdapter`, `cliHarnessRunner`, Board gate mapping |
| `src/model.ts` | Prices, `SpendMeter`, system prompts |
| `src/types.ts` | `RealizeLink` (T-10's PartyLink shape), `IdeateResult`, `RealizeEvent` |
| `src/fake.ts` | Fake models and harness runner for tests |

## Outputs (`<game>/.buildparty/`)

- `GameSoul.md` and `style-bible.md`: T-06's formats; the style bible is the
  voted option.
- `plan.json`: T-06's `plan.json` plus `revision`, `lanes` (id, name, focus,
  owner) and a `laneId` per task. Schema: `partyPlanSchema()` extends
  `server/flow/schema/plan.schema.json` in code. Board task ids are `P-01`
  for revision 1 and `r2-P-01` after a revision.

## Tests

- `npm test` (`make producer-test`, part of `make test`): the five scenarios
  (everyone takes the defaults, a split style vote, two friends claim one
  lane, a friend leaves owning a lane, a plan rejected and revised) plus a
  timeout and a lock, on the real Board logic; the adapter runs one real
  `harness run --fake` on a copy of `games/smoke`; units.
- `npm run test:live` (`make producer-live`): real Sonnet and Opus, capped at
  $1. Skips without `ANTHROPIC_API_KEY`.
