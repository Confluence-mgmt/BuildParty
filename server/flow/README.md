# server/flow: the solo question flow (T-06)

One person goes from "I want to make a game" to an approved brief and a build
plan, one question at a time. Every question has a recommended default and a
one-line why; Enter, "ok" or "I don't know" takes the default. Decisions:
`docs/decisions/0006-question-flow.md`.

```sh
cd server/flow && npm ci
bin/flow.mjs start --game games/my-game              # interactive
bin/flow.mjs start --game games/my-game --script tests/scripts/normal.json
bin/flow.mjs validate --game games/my-game           # schema-check the three files
bin/flow.mjs check-plan --game games/my-game         # plan.json through `harness run --fake`
bin/flow.mjs serve --port 8787                       # JSON API + text-only page (app/flow/)
```

With `ANTHROPIC_API_KEY` set, Sonnet (`claude-sonnet-5-5`) phrases each
question and may personalise the core loop and mechanics defaults, and Opus
(`claude-opus-5-5`) writes the final brief. Without it, or with `--offline`,
the flow uses its own questions and brief. Model output is re-checked by the
same guardrails as player answers before it is kept.

## Steps

Ideate: pitch (one sentence), 4 reference vibes if stuck, genre anchor, core
loop, three mechanics max, tone, scope. Realize: kit, camera and controls, art
style (3 text options), audio mood, players, target (web first).

## Outputs (`<game>/.buildparty/`)

- `GameSoul.md`: the brief. Fields in `schema/gamesoul.schema.json`.
- `style-bible.md`: palette, shapes, references, do and don't. `schema/style-bible.schema.json`.
- `plan.json`: kit setup plus ordered tasks with acceptance checks, one
  `harness run --task ... --accept ...` per task. `schema/plan.schema.json`.

The markdown is the source of truth: `src/outputs.ts` parses it back and the
schema checks the result, so a hand edit that breaks a rule (a fourth
mechanic) fails `flow validate`. Sample outputs: `examples/`.

## Guardrails

- Named commercial games, characters or brands (`src/guard.ts`) are never
  copied: the flow offers an original take and asks again.
- More than 3 mechanics, a bigger scope, MMO, open world, crafting, skill
  trees or multiplayer get cut to one sitting and parked under "Later".
- The kit is always a Summer template that runs on our pinned Godot
  (`src/kits.ts`, checked against `vendor/summer/TEMPLATES.md`).

## JSON API

| Call | Body | Returns |
|---|---|---|
| `POST /api/flow` | `{"game": "games/<name>"}` | `201 {id, question, done}` |
| `GET /api/flow/:id` | | `{id, question, done, answers}` |
| `POST /api/flow/:id/answer` | `{"answer": "..."}` | `{reply, question, done}`; when done also `files` and `gameSoul` |

`question` has `step`, `phase`, `number`, `total`, `text`, `options`,
`recommended`, `recommendedLabel`, `why` and `note` (why the last answer was
redirected). `reply` has `usedDefault`, `redirect`, `cut` and `note`.
Sessions are in memory; `FlowSession.state` is plain JSON if T-08 wants to
store it.

## Tests

- `npm test` (`make flow-test`, part of `make test` in CI): four scripted
  answer sets in `tests/scripts/` (normal, frozen, IP request, scope creep)
  with mocked models and with none, "I don't know" at every step, kits,
  guardrails, the API, and the plan dry run through the harness CLI.
- `npm run test:live` (`make flow-live`): real models; skips without
  `ANTHROPIC_API_KEY`.
