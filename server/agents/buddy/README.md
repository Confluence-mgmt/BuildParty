# server/agents/buddy: the buddy agent (T-12)

One buddy per friend. It greets them, interviews them with the T-06 ideate
steps, drafts a pitch card and asks "May I post this to the Board?", relays
the other friends' cards in one line and turns their reaction into a vote or
a card, collects add-ons and worries for the leader in leader mode, and
explains phase changes and failures in plain words. Personality and rules:
`agents/buddy/AGENT.md`. Decisions: `docs/decisions/0012-buddy-agent.md`.

```ts
import { BuddyHub, ClaudeBuddyModel } from "./src/index.ts";

const hub = new BuddyHub({ modelFor: (memberId, meter) => new ClaudeBuddyModel(meter), capUsd: 0.5 });
hub.attach(link);                  // T-10's PartyLink: board(), say(), act()
await hub.onMemberJoined("m1");    // greeting + warm-up question
await hub.onChat("m1", "...");     // every chat-to-buddy message
await hub.onBoardEvents(events);   // after each accepted action (T-15)
await hub.onNotice(null, { code: "gate-build-fail", text: "..." });
```

Without `modelFor` (or past a member's cap) the buddy uses built-in wording.

## Files

| File | What |
|---|---|
| `src/buddy.ts` | The state machine for one friend |
| `src/hub.ts` | `BuddyHub`: the `BuddyGateway`, one buddy per member, per-member ordering, storage |
| `src/model.ts` | `BuddyModel`, `ClaudeBuddyModel` (Haiku and Sonnet), prices, `SpendMeter` |
| `src/words.ts` | Consent, quick reactions and intents without a model |
| `src/explain.ts` | Phases, gate failures and error codes in plain words |
| `src/memory.ts` | `BuddyRecord`, `MemoryStore`, `InMemoryStore` |
| `src/types.ts` | `BuddyAction`, `BoardPort`, T-10's `BuddyGateway` and `PartyLink` |
| `src/fake.ts` | `FakeBuddyModel` for tests |

## Tests

- `npm test` (`make buddy-test`, part of `make test`): scripted conversations
  on the real Board logic with mocked models or none: normal path, model
  path, relays and votes, a frozen friend, a friend who says no, IP requests,
  leader-mode add-ons and worries, notices, restart from storage, the spend
  cap, the Claude wrapper on a fake client, and T-10's `PartyLink`.
- `npm run test:live` (`make buddy-live`): real Haiku and Sonnet, two
  friends, under $1. Skips without `ANTHROPIC_API_KEY`.
