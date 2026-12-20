# Gates

## What it does

Every change passes four gates before a friend sees it: build check, headless
playtest, a code-blind reviewer, then merge. A failure goes to the debugger
loop, which records the error signature and fix.

### Code-first verdict (T-54c)

The gates (`server/gates/`, overview in its README and decision 0007)
decide whether a worker's change reaches a friend's game. T-54c adds a
**code-first verdict**: code decides every hard fact before the reviewer
model is asked anything, and the reviewer judges only what code can't see.

Status: **part 1 merged as standalone modules, not wired yet.** The live
gates still use the T-07 reviewer (`src/reviewer.ts`). Part 2 adds the one
call site in `src/pipeline.ts` after T-34 merges, then calibrates on T-54's
stored bundles.

1. **Hard facts (code, before the model).** Any failed *must* rejects here
   and the reviewer is never called ($0, same answer every time):
   - error lines from the run;
   - blank frames (one colour bucket covers 99.5% of a frame, or under 2
     visible colours; fails when more than half the frames are blank);
   - every input demo expectation (T-08c);
   - the mutant check and the hands-off replay, when T-47 supplies them
     (`mutant: {baseAllPass, handsOffSame}`);
   - a must criterion mapped to any evidence that does not exist (a `demo:`
     label the worker never wrote, a `test:` ref with no findings), even
     when its other refs matched;
   - frames that are missing or not readable PNGs;
   - **palette distance**: the share-weighted mean CIEDE2000 distance of
     the frame's dominant colours (4-bit buckets covering 90% of the frame)
     to the nearest style bible colour. Under 12 is on palette. 12 to 30 is
     a *should* note. Over 30 is a gross violation, a *must* failure. The
     neon-pink-on-a-muted-bible case measures about 39.
2. **Rubric tiers (RS-3).** Every check is `must` or `should`
   (`src/rubric.ts`). Acceptance criteria are must unless the plan marks them
   (`{text, tier: "should"}` or a `(should)` prefix). Palette drift, font
   class and a low look score are should. A missed should becomes a note
   for the next worker, never a reject.
3. **The reviewer judges only what code can't** (`agents/judge/AGENT.md`,
   Opus 5.5). It gets numbered evidence: `F1..` frames, `D1..` demo
   expectations with measured values, `P1..` probes, `T1..` findings, `M1`
   the mutant check, plus what code already checked. For each criterion it
   returns `met`, the evidence ids that show it and a reason. Code then
   checks the answer: a `met` that cites no valid id, or none of the
   criterion's mapped ids, counts as not met. A missing criterion verdict
   fails closed.
4. **The look is a score from 0 to 1.** Under 0.25, or marked `gross` by
   the reviewer, it rejects. Under 0.5 it is a note. Fonts are judged by
   class (pixel, serif, sans, monospace, handwritten, from the style
   bible's words: "Press Start 2P" is pixel), never by exact face, and a
   mismatch is only a note.

The output is a harness `Verdict` with one criterion per acceptance item, so
`verdictPasses` and the merge path work unchanged. It also carries `notes`,
`checks`, `decidedBy` (`code` or `reviewer`), `look` and the palette facts.

Engines with no headless playtest (Roblox) use the non-visual gates
instead: build, playtest skipped, reviewer on code evidence
([roblox-agents.md](roblox-agents.md), T-37).

## How it works

- `server/gates/src/`: `pipeline.ts` (gate order), `playtest.ts` plus
  `godot/playtest.gd` (10 game seconds, movement probe, seeded random input,
  menu presses, screenshots and a frame sheet), `demo.ts` (input demos: a
  mechanic task must ship `.buildparty/demos/<taskId>.json` with timed inputs
  and state checks, replayed at a fixed 30 fps; when the game reloads its
  level the demo finds the new player through playtest.gd's `_find_player`), `reviewer.ts` (Opus,
  code-blind: task, acceptance, GameSoul, style bible, images, findings;
  the look is judged only on what the task adds or changes, so a genre
  kit's untouched art is not a reason to fail a task that is not about the
  look),
  `debuglog.ts` ([debug-log](../debug-log.md)).
- Agent folders `server/gates/agents/{reviewer,playtester,debugger}/`
  (AGENT.md, skills, checklists, examples).
- Decisions: [0003](../decisions/0003-debug-protocol.md),
  [0007](../decisions/0007-gates.md), [0008c](../decisions/0008c-input-demos.md).
- T-54c: `src/verdict.ts` (`decide`), `src/rubric.ts`, `src/color.ts`, `src/rejudge.ts`, prompt `server/gates/agents/judge/AGENT.md`; decision [0054c](../decisions/0054c-code-first-reviewer.md).

### Late players and containers (T-54d)

`playtest.gd` sets up at frame 2 only if a sure player is already there: a
2D or 3D node in the `player` group, or a node whose name or script says
player and that is a physics body or already has a 2D/3D child. Otherwise
it keeps pressing start buttons (if any) and waits, up to `PLAYER_WAIT` (4
game seconds), then sets up with whatever it finds; the probe plan starts
from that moment (pulled back into the boot second if needed, so every probe
window still ends before the run does). The name and script fallback never
returns a container: a node named `Players`, or a non-body node holding a
player (a group member, or a physics body named or scripted like a player)
or a player spawner. A physics body is never a container, so a `Player`
body with `PlayerSprite` or `PlayerInput` children is still the player at
frame 2. While it waits, a game with no player-like node at all may get a
visible start-like button (Next, OK, Go) pressed, up to 4 times. Before this, the open-world kit (terrain
first, hero spawned into `Players` after) had its empty `Players` Node3D
probed, and every open-world task failed "player can't move". Test:
`server/gates/tests/godot/late-player.test.ts` (real Godot).

### Using the code-first verdict

In the gates (part 2): `GatePipeline` takes an optional `judge`. With one,
the reviewer gate calls `decide()` instead of the classic reviewer; the
studio CLI and the live e2e studio pass `codeFirstJudge()`
(`src/evidence.ts`). Since Dec 19 the code-first verdict is the product
default (unset or `code-first`); `BP_REVIEWER=classic` brings back the
classic reviewer. Why: on T-95's wrong-change set code-first had precision
100% / recall 40% against classic 80% / 27%, and in T-94's live party runs
the classic reviewer rejected correct first versions 3 times (once 5/10 on
pastel colours while the loop played and every demo check passed). T-54's
baseline sweep predates this and measured the classic reviewer. A code-decided
reject reads "Rejected by measurement before the reviewer looked: ..." and
costs nothing; the next attempt's feedback lists every failed must and the
notes (missed shoulds, soft look findings) separately.

`verdictInputFor` (`src/evidence.ts`) builds the input from what the gates
measured: the same images the classic reviewer gets, each with its source
(demo shot, demo or play frame sheet, play shot, first screen before a
menu press), demo expectation results, movement probes, the playtest's
checks and menu presses as findings, and the extracted error lines. The
mutant result stays empty until T-47 adds it.

```ts
import { ClaudeJudge, decide } from "./src/verdict.ts";
const v = await decide({ task, acceptance, styleBible, gameSoul, frames, demo, mutant, errors }, new ClaudeJudge());
```

### Evidence bundles (format agreed for T-54)

A bundle is a folder. `make reviewer-rejudge` (tools/worker-eval) loads
each sweep attempt's `harness/attempt-n/gates/bundle.json` with
`loadBundle`, runs `decide()` on it and compares with the hidden
verifier's `attempt-n/bundle/verifier/verifier.json` next to it. The
server's own `rejudge(findBundles(dir), judgeFor)` in `src/rejudge.ts` is
the dry replay path for labelled fixture bundles.

- `bundle.json` (`BundleSchema`): `version: 1`, `id`, `task`,
  `acceptance` (strings or `{text, tier?, evidence?}` with T-47's evidence
  refs `demo:<label>`, `shot:<label>`, `probe:<action>`, `test:<name>`,
  `visible:<fact>`), `gameSoul?`, `styleBible?`, `frames` (`{file, label,
  source: demo|play|sheet|first-screen}`, files inside the folder), `demo?`
  (`{results: [{label, ok, detail}]}`), `mutant?`, `probes?`, `findings?`,
  `errors`, and `label: {verifier, why?}`, the hidden verifier's result.
- `judge.json` (optional): a recorded reviewer reply, replayed by
  `RecordedJudge` for dry runs.

Every gate run that reaches the reviewer writes `bundle.json` into its out
folder (next to `gates.json`, frames relative to it, `id` = the plan task
id or `gates`), whichever reviewer runs. It has no `label`: the worker-eval re-judge reads the verifier's result
from the attempt folder, so stored sweeps can be re-judged with the
code-first verdict without paying for workers again.

`rejudge` reports precision (of the changes the gate passed, the share the
verifier passed) and recall (of the changes the verifier passed, the share
the gate passed), and the cost.

### Mutant check (T-47)

`new GatePipeline(gates, { mutantCheck: true })` (the party's real workers
turn it on; default off). After the input demo passes on the change, the
pipeline replays it on the unchanged game (a copy of the worker's copy with
every changed file put back) and, for mechanic tasks whose demo presses
keys, with no input. A demo that passes on the base, or gives the same
results hands-off, fails the playtest gate before the reviewer with "your
demo passes without your change; check something only the new mechanic
does". Notes go in `<gate out>/mutant/mutant.txt`; the result reaches the
code-first verdict as evidence M1. A base replay whose only failure is a
`setup.set` preset the base cannot take (a property the change adds) is
judged on its expectations (T-95), so such a demo still counts as passing
without the change. Details: [AI workers](ai-workers.md).

### Demos as evidence (T-54e)

With `demoEvidence` (the eval sweep and the party's real workers), the
worker's own input demo is evidence, not a gate. A demo whose game ran
cleanly but whose expectations failed, or that fails the mutant check,
goes to the reviewer with a "not proof" note (a `should` fact in the
code-first verdict, `demo.notProof` in the bundle). A demo is proof only
when it passes and differs from the base and hands-off replays. Error lines
or a crash during the demo, a demo that did not run to its end, or one
that rendered no frames still reject at playtest (`onlyExpectationsFailed`).
On the code-first path the judge is told the demo is not proof, and D ids
alone can't meet a criterion. The replayer
(`games/_shared/demo/demo.gd`) also compares flags as 1/0, retries a point
check for 1 s when its node has not spawned yet, and skips range-check
frames without the node. Why: 8 of the 13 baseline misses (run
50216997114) were correct changes with wrong worker expectations. Research
basis: PR 124. Decision [0054e](../decisions/0054e-infra-error-demo-evidence.md).

### Plan contracts (T-95)

`GateInput.contract` (optional): what the plan promised, as checks the
gate owns. `ContractSchema` in `server/gates/src/contract.ts`: `promise`
(one line), 1 to 4 `scenarios` in the demo format, optional
`allow_errors` (error lines the base game already prints, at most 5). After
the worker demo and mutant check, the pipeline replays every scenario on
the copy (outputs in `<gate out>/contract/scenario-n/`, summary
`contract.json`). A failed expectation, a crash, or an error line outside
`allow_errors` rejects at `playtest` with the measured values: "The change
does not do what the plan promised (<promise>): <scenario>: <check>
(<value>)". An invalid contract also rejects. No contract, no step.

On the party path the lead writes the contract by default
(`BP_CONTRACTS=0` turns it off; on since its blind held-out score met the
bar, decision 0095): `HarnessDeps.contracts` runs after the plan and before
the first worker, on the unchanged game, from the player's words
(`engineContracts` in `server/harness/src/contractwriter.ts`, wired in
`server/app/src/realtask.ts`). It is saved as `<artifacts>/contract.json`
and passed to every attempt's gates. A writer failure means no contract,
so today's gates.

T-96 changes (from live-model party runs, not re-measured on the replay
set; see decision 0095):

- The starter plan's **Core loop** task writes no contract (`levelTask` in
  `server/app/src/realtask.ts`, harness option `noContract`). It builds the
  level, and three blind contracts for it fixed positions the worker had
  yet to choose and refused every attempt. Its playtest and reviewer gates
  stay.
- Writer prompt (`server/harness/agents/contract-writer/AGENT.md`): an ask
  without a number gets a lower bound of at least 1.3x the base and an upper
  bound no tighter than 3x; speeds are read as a mean over a window, not one
  frame's maximum; never check positions of level content the task builds.

Demo probes added for contracts (`server/gates/src/demo.ts`, replayed by
`games/_shared/demo/demo.gd`): `text` (first shown Label, RichTextLabel or
Label3D matching `pattern`; capture group 1 read as a number when it is
one), `children` (number of shown children of `node`), `first` (first node
in a `group`, with a `script`, or of a Godot `class` under `under`, direct
children unless `deep`), and `setup.set` (up to 4 autoload properties set
before the scene starts, e.g. `LevelManager.current_index`). Exact amounts
use `eq` with `tolerance`. Inputs may name a `key` (`Shift`, `Z`) instead of
an action, sent as a key event, so a contract need not guess the action
name a worker will pick. A preset the game cannot take fails the demo
(check `demo-setup`, "could not be set up"), for worker demos too.

Why the mutant check misses wrong changes: it asks whether the worker's
demo behaves differently on the unchanged game or hands-off. Any change
that moves something passes that, and the worker's expectations encode its
own belief, so a wrong value or half a job passes its own demo. A contract
is the plan's claim, checked by code. Measured on T-92's set with the
eval contracts: precision 41% to 100%, recall 100% (see
[worker-eval](worker-eval.md)). Decision
[0095](../decisions/0095-plan-contracts.md).

## How to test it

- `make gates-test` (mocked reviewer, request snapshot); input demos on real
  Godot in `server/gates/tests/godot/demos.test.ts`. Live: `make gates-live` (paid).

Contracts: `server/gates/tests/contract.test.ts` (schema refusals, outcome with
allowed errors, reasons, the pipeline rejects at playtest with the measured
value and skips the step without a contract). Real Godot:
`server/gates/tests/godot/demos.test.ts` "T-95 probes" (`text` with a
capture group, `children` counting shown children only, `first` by script,
group and class with `under` and `deep`, `setup.set`, and a preset the game
cannot take failing the run).

Code-first verdict:

`cd server/gates && npm test` (all dry, mocked reviewer, in `make gates-test`):

- `tests/color.test.ts`: CIEDE2000 against the Sharma (2005) reference
  pairs; near colours pass, neon pink is gross; dominant colours; blank.
- `tests/verdict.test.ts`: rubric tiers and evidence mapping, font classes,
  every hard fact short-circuits with no reviewer call, per-criterion
  verdicts tied to evidence ids, unsupported claims, should misses, look
  floor, font notes, and the prompt only asks what code can't decide.
- `tests/pipeline-codefirst.test.ts`: the pipeline with a recorded judge.
  A gross palette, blank frames or error lines reject before any model
  call ($0); a missed should passes with a note; a missed must rejects with
  the reviewer's reason; the classic reviewer never runs; the stored
  bundle re-loads with sources and findings; `BP_REVIEWER` values.
- `tests/rejudge.test.ts`: 12 stored bundles in `tests/fixtures/bundles/`
  (made by `tests/fixtures/make-bundles.ts`), modelled on the batch 6
  causes, each with a known label, give the expected verdict, and the 6
  code-decided ones never reach the reviewer. Their precision and recall
  of 1 only checks the plumbing (the labels were written with the
  fixtures); it is **not** calibration, which needs T-54's real bundles.
  A symlinked frame that points outside its bundle is refused.

### Batch 6 rejections: would a person agree?

The per-task reviewer replies are in the studio-run artifacts of runs
50149207286 and 50149213885, which this worker's sandbox could not
download. From the recorded causes (docs/PROGRESS.md, T-08b batch 6):

| Cause | Tasks | A person would agree? | New verdict |
|---|---|---|---|
| Criteria the reviewer can't see (log lines, GUT results) | many | yes, unprovable as written | fixed upstream (PR 70); unmatched evidence fails by code |
| Demo expectation off by a cell or frame (crate P-05, P-07) | 2 | yes | must, code, no reviewer call |
| Mechanic detected from wording (fox P-01) | 1 | no | fixed upstream (`mechanic` flag) |
| Exact palette colours | several | no, when shades are close | palette by CIEDE2000, drift is a note |
| Pixel-art font face | several | no | font by class, a note |
| Worker hit max_turns (crate P-01) | 1 | n/a, never reached the reviewer | unchanged |

Part 2 replaces this table with the per-task list from T-54's bundles and
records each calibration round in `docs/worker-eval-results.md`.

## Limits

- The merge queue's re-gate after a rebase does not replay the plan
  contract (T-95); only the task's own gate run does.
- The reviewer sees pictures and measured findings, never code, so it cannot
  judge code quality or docs.
- Live runs showed tasks failing the reviewer even after build and playtest
  passed (T-08b batch 6; batch 7: 0 of 15, mostly criteria about logs and
  tests and untouched kit art, fixed in the T-08b criteria PR).

Code-first verdict:

- The default since Dec 19 (`BP_REVIEWER=classic` opts out) without the
  planned re-judge calibration: the set and live evidence above showed the
  classic reviewer is worse. Thresholds (12, 30, 0.25, 0.5) are still first
  guesses from the fixtures; calibrate them on real bundles (target
  precision and recall 0.85) when a re-judge runs.
- Dominant colours ignore the smallest 10% of the frame, so a small neon
  accent never counts. That is on purpose.
- Contact sheets (`source: "sheet"`) are not pixel-checked.

## Borrowed from

OpenGame Debug Skill protocol (Apache-2.0, `vendor/opengame`), Genex check
tool (MIT).

Code-first verdict (T-54c):

- **PlayProof (AWS builder post)**, "agents create, code decides": hard
  gates in code before any model opinion, and the two-run controls versus
  hands-off test. Kept: code-first order and the hands-off check (run by
  T-47). Changed: our hard facts are the Godot gates we already have.
  <https://builder.aws.com/content/3K9SDVqPllv4HmlKgVVupkP2x8N/the-lighthouse-that-wouldnt-turn-building-an-ai-game-studio-that-plays-its-own-games>
- **GameLogicBench**, mutant validation: a check must fail when the
  capability is removed. Kept as a must fact; the replay itself is T-47's.
  <https://arxiv.org/abs/2609.21562>
- **Anthropic, "Harness design for long-running apps"**: a separate
  evaluator with hard per-criterion thresholds, tuned by reading its logs
  against human judgment. Kept: per-criterion verdicts, thresholds in code,
  calibration against labels (part 2).
  <https://www.anthropic.com/engineering/harness-design-long-running-apps>
- **GameCraft-Bench**: rubric-guided multimodal judge over replayed
  traces, and its finding that judges run mildly permissive. Kept: rubric
  per criterion and evidence-tied answers; a `met` without evidence counts
  as not met. <https://arxiv.org/abs/2606.17861v1>
- **CIEDE2000** (CIE 142-2001; Sharma, Wu, Dalal 2005, "The CIEDE2000
  Color-Difference Formula"), the standard perceptual colour distance,
  implemented from the paper and checked against its reference pairs.
- **godot-mcp-runtime** (MIT): its `likelyBlank` screenshot flag. Kept the
  idea, written as our own one-bucket check.
  <https://github.com/Erodenn/godot-mcp-runtime>
- **CodeMonkeys**: selection is the bottleneck, so a deterministic selector
  is worth most. Kept: code decides wherever it can.
  <https://arxiv.org/html/2501.14723v1>
- No cited source: tiers, font classes, the look floor, fail-closed rules,
  colour buckets and the blank threshold. One-line justifications are in
  decision 0054c.

Late players (T-54d): no borrowed mechanism. Waiting for the game's own
"player" group before probing follows the agent-playtesting skill's rule
(`.claude/skills/agent-playtesting`: probe a measured subject, not a guess);
the container rule is our own fix for the T-54 sweep failure.
