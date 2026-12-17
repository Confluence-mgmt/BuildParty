# server/e2e: one sentence to a playable web build (T-08)

```sh
make studio IDEA="a cozy game where you grow glowing mushrooms"     # live, real models
server/e2e/bin/studio.mjs new "a puzzle game with crates" --fake     # $0: no models
```

On GitHub, use the **studio** workflow instead (Actions, studio, Run
workflow; works from the phone app): it runs the same command, deploys the
build to Cloudflare Pages, prints the play link and opens the game as a PR.
Why a workflow: `docs/decisions/0008-m1-backend.md`.

## Steps (`src/studio.ts`)

1. Question flow (T-06) in auto mode: the idea answers the pitch, every other
   question takes its recommended default. Writes `games/<slug>/.buildparty/`.
2. Kit: runs `plan.kit.setup` (only the exact shape the flow writes), then
   `scripts/game/normalize.py` (stretch mode for phones, GL Compatibility,
   the single-threaded Web preset).
3. Each `plan.json` task through the T-05 harness with the T-07 gates (build
   check, playtest, reviewer, merge), in order. One game budget (`--budget-usd`,
   default $8), a per-task cap (`--task-usd`, $2), a per-attempt cap
   (`--worker-usd`, $1), 2 attempts per task and a 45-minute deadline for
   starting tasks. A failed task is reported and the game keeps its last
   passing state; the next tasks still run.
4. Web export (`scripts/ci/export-web.sh`).

The build gate is quick (import and script load) on each task; the full
export runs once at the end. `--full-build` runs the full check every time.

## Outputs (`build/studio/<slug>/`, or `--out`)

`summary.md` and `summary.json` (brief, kit, each task with its gates, cost,
minutes and reason, total cost and time), `flow.txt` (questions and the
answers taken), the three brief files, `screenshots/<task>.png`, the kit,
normalize and export logs, and `tasks/<id>/` with each harness run.

Exit 0 when the build is playable (`passed` or `partial`), 1 when not.

## Tests

`npm test` (`make e2e-test`, part of `make test`): the whole pipeline with
fake models and a fake kit copy: order, merge, budget, deadline, failure
reports, the kit-setup allowlist and the CLI.
