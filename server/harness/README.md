# server/harness: the studio harness (T-05)

Lead plans, workers edit their own copy of a Godot game, checks run in a
sandbox, a code-blind judge scores screenshots, and only passing work is
merged back. Design: `docs/decisions/0004-harness.md`.

```sh
cd server/harness && npm ci
# Dry run, no API key, no Godot:
bin/harness.mjs run --game ../../games/smoke --task "make the sprite red" --fake
# Real run (Claude + Godot; costs money, capped):
ANTHROPIC_API_KEY=... bin/harness.mjs run --game ../../games/smoke \
  --task "make the sprite move twice as fast and turn red" --task-usd 5
```

Exit 0 when the task passed, 1 when it failed, 2 on a usage error. The JSON
result and `result.json`, diffs, logs and screenshots go to
`build/harness/<run id>/` (or `--out`).

With the T-07 gates (build check, playtest, reviewer, then merge), run it
through `server/gates` instead: `server/gates/bin/gates.mjs run ...` (see
`server/gates/README.md`). `runHarness()` takes the gates as `deps.gates`.

## Tests

- `npm test`: mocked models, run by `make test` in CI.
- `npm run test:godot`: real Godot health check (installs the pinned Godot
  when `CI=true` or `BP_GODOT_TESTS=1`; or set `GODOT`).
- `npm run test:live` (`make harness-live`): real Claude, skips without
  `ANTHROPIC_API_KEY`.

## Layout

- `src/harness.ts` the loop · `src/claude.ts` lead, worker, judge ·
  `src/sandbox.ts` and `src/netproxy.ts` ProcessSandbox · `src/guard.ts`
  worker tool guard · `src/workspace.ts` worker copies, diff, merge ·
  `src/checks.ts` Godot checks · `src/budget.ts` caps · `src/fake.ts` fakes
- `agents/<role>/AGENT.md` role prompts (lead, gameplay-programmer, judge)
- `ci/harness-live.yml` pointer: the live workflow is `.github/workflows/harness-live.yml` (manual run)
