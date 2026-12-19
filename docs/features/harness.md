# Harness

## What it does

The studio harness turns one task on a game folder into a merged change: a
lead plans, a worker edits its own copy, checks and gates run, a judge or the
reviewer scores what a player would see, and only passing work lands. At most
5 rounds per task (T-54b): at most 3 start from the base, and a round that
failed at the demo, playtest, reviewer or its own checks is repaired (the
next round continues its copy) instead of restarted.

Since T-54b the worker has eyes: it runs, plays and looks at its own change
before it may finish (`check`, `run_demo`, `screenshot`), reads a cheat-sheet
card for its kit, gets the debug log's likely traps before attempt 1, and
reads what earlier attempts at the same task tried.

## How it works

- `server/harness/src/`: `harness.ts` (`runHarness`, attempts, stuck rule),
  `agents.ts` and `claude.ts` (lead on Opus with read-only tools, workers on
  Sonnet with file tools only, Claude Agent SDK), `workspace.ts` (worker
  copies, tree hashes), `guard.ts` (writes only inside the copy),
  `sandbox.ts` (ProcessSandbox: timeouts, `prlimit`, minimal environment;
  every run with a filesystem policy is a worker tool process in T-26c's
  jail, seeing only its workspace: [harness sandbox](harness-sandbox.md);
  `confine.sh` and the allowlist proxy `netproxy.ts` remain for the
  fallback and unconfined runs),
  `checks.ts` (Godot health check), `budget.ts` (USD and turn caps),
  `fake.ts` (no-model runs), `cli.ts` (`harness run`).
- Prompts `server/harness/agents/{lead,gameplay-programmer,judge}/AGENT.md`.
  T-53 adds specialist worker profiles (off by default, `BP_ROLES=1`):
  [role profiles](roles.md), `roles.ts`.
  The lead writes criteria the input demo or screenshots can show. With the
  gates, the harness drops lead-added criteria about logs, printed lines,
  tests or code (`unseeableCriterion`: the gates' reviewer never sees
  those); the caller's criteria always stay, and a plan left with none ends
  the run with an error. Pure "no errors" criteria stay (the reviewer sees
  error lines).
- Hooks for the party: `submit` (the merge queue) and `onMerged` (hot
  reload, which takes a change back out when it can't go live:
  `revertOnFailure` in `server/livereload`); the app runs party tasks through
  `server/app/src/queue.ts` (`queuedRunner`).
- Decision: [0004](../decisions/0004-harness.md).

### Worker eyes, repair rounds, kit cards, failure memory (T-54b)

Decision: [0054b](../decisions/0054b-worker-eyes.md).

- **Tools** (`selfcheck.ts`, bound to the Agent SDK in `workertools.ts` as an
  in-process MCP server `bp`): `check()` runs the engine adapter's quick check
  (import plus Genex's whole-project load) and returns the error lines with
  their `res://` locations; `run_demo(on?)` loads the worker's
  `.buildparty/demos/<task id>.json` with the gates' own loader and replays it
  with the adapter's `runDemo` (the playtest gate's replayer), returning each
  expectation's measured value against the expected one and the marked frames
  as images; `on: "base"` replays it on a scratch copy of the game before the
  change (the mutant check: a demo that passes there proves nothing);
  `screenshot(t_ms, inputs?)` is a one-shot demo returning one frame and
  `likelyBlank` (almost one colour). Every run goes through the adapter, so
  through the sandbox: T-26c's launcher, T-26e's worker jail, no network, no
  secrets. 12 calls per attempt; `workerTurns` 60 (was 40), `taskTurns` 300.
- **Finish rule.** The ledger of what each tool saw, and on which tree
  (`treeHash` after the run), is kept by the harness, never the model. A Stop
  hook (`finishGuard`) sends a finish back to the worker, with the reason, up
  to 3 times while the last `check()` is not clean on the current files, or a
  demo is needed (mechanic task with a task id, or a demo the worker wrote)
  and the last `run_demo()` did not pass on them. If the worker still stops,
  the harness records `self_check_failed` and repairs; the gates never run on
  it. The worker's own run is evidence, never a pass: the gates still judge.
- **Repair rounds** (`harness.ts`): after `playtest_failed`, `judge_failed`
  or `self_check_failed` (and a self-checking worker out of turns) the next
  round is the base plus the failed round's frozen change (the snapshot taken
  before any check ran code) and keeps its base and merge-queue base version.
  A repair after a gate rejection that changes nothing is `no_changes`, not
  gated again. Feedback is structured:
  failing gate, each failing demo expectation (measured against expected) and
  reviewer criterion, then the gate's usual feedback; up to 4 frames of the
  failing run go to a folder the worker may `Read`. Build failures, no
  changes, symlinks and early stops restart from the base.
- **Kit cards** (`kitcards.ts`): `games/_kits/<kit>/KIT-CARD.md` for the
  shared-world kits and `games/_shared/kit-cards/<template id>.md` for the
  Summer templates (2d-brario-platformer, 2d-grid-puzzle), picked by the
  game's `template.json` id (plus `addons/bp_kit` for a shared-world kit),
  always read from the repo, never from the game folder. The lead and every
  worker get it in their prompt.
- **Failure memory** (`attempts.ts`): `.buildparty/attempts/<task id or
  hash>.json` in the game: per attempt its id, the worker's summary (the
  hypothesis), the label (`build_fail`, `demo_fail`, `playtest_fail`,
  `review_fail`, `self_check_fail`, `no_change`, `stopped`, `passed`, ...)
  and the reason. The last 6 go into every worker's prompt, so the next
  attempt and the next sprint know what failed. Never copied, diffed or merged
  (`workspace.ts` `IGNORED`), and the game store and version history ignore
  it. With `submit` (a live party game) it is off
  unless `attemptsDir` is given: T-47 passes a folder outside the live game.
- **Debug log up front** (`prefeed.ts`): before attempt 1 the worker gets the
  `docs/debug-log.md` entries sharing the most words with the task, plan and
  kit card (the 2 most-seen build and playtest entries when none do). Real
  runs record verified fixes (`gates run` now defaults to `--record-fixes`;
  the studio's live pipeline sets it).

### infra_error and the tools engine (T-54e)

A worker tool (check, run_demo, screenshot) that throws, or a check that
fails with no error line, is an `infra_error`: logged as
`[tools] check: infra_error: ...`, shown to the worker as "not your code",
and never blocks the finish; the gates judge with their own checks. The
tools get the Godot binary and isolation setting the gates' checks resolved
(`toolEngine` in `tools/worker-eval/src/engine.ts`), because a bare
`engineFor(gameDir)` had no binary in the eval runner (sweep 50231179263:
0/26 with 26/26 verified). `worker-eval run` preflights the tools at $0 on
an untouched base and exits 70 before any spend when they can't run. The
sandbox's user-namespace probe now returns its own error text, shown in a
real worker's refusal, and retries once. Decision
[0054e](../decisions/0054e-infra-error-demo-evidence.md).

## How to test it

- `make harness-test` (fake models, real sandbox). `make studio` and the
  `studio.yml` workflow run a whole game from a prompt.
- T-54b: `tests/selfcheck.test.ts` (dry: tool shapes, finish rule and Stop
  hook, repair rounds from the previous copy, kit cards injected, debug log
  before attempt 1, failure memory into the next attempt and sprint) and
  `tests/godot/selfcheck.test.ts` (real Godot through the sandbox on the
  platformer kit: clean check, passing demo with frames, the base run's
  mutant hint, a non-blank screenshot, a broken script's error line).
- Worker reliability is measured with `make worker-eval` (T-54); results in
  [worker-eval-results](../worker-eval-results.md).
- Live: `make harness-live` and `harness-live.yml` (paid; log every run in
  [spend-log](../spend-log.md)).

## Limits

- Worker reliability is the biggest gap: in the 14 paid live runs only 1 task
  was accepted (T-08b batch 6; batch 7 accepted 0 of 15). T-47 (real workers in the party) and T-54
  (reliability fixes) work on it.
- Process isolation for party game code is being tightened (T-26c).
- T-54b: the tools need an engine that replays demos (Godot); on another
  engine only `check()` is required. `screenshot` and `run_demo` cost a Godot
  run each (seconds to tens of seconds), which is why the call cap exists.
  The worker's mutant check is advice in the prompt; the gate's own mutant
  check is T-47's.

## Borrowed from

Genex Loop pattern (MIT): lead plus workers, worker copies, judge, health
check, ProcessSandbox. Ported, not copied (see 0004).

T-54b (each mechanism, source, what we kept or changed; research report
`worker-reliability.md`, R2, R6, R7):

| Mechanism | Borrowed from | Kept / changed |
|---|---|---|
| `check`, `run_demo`, `screenshot` tools; `likelyBlank` | godot-mcp-runtime and the Godot MCP servers ([Coding-Solo/godot-mcp](https://github.com/Coding-Solo/godot-mcp), MIT: run project, get debug output, screenshot); Anthropic, [harness design for long-running apps](https://www.anthropic.com/engineering/harness-design-long-running-apps) (the agent checks its own work against the running app before it claims done) | Kept: run, errors, frame, blank stat. Changed: in-process SDK tools (no MCP server process), every run through our sandbox, demo replay is our gate's replayer so a local pass predicts the gate |
| Demo first, must fail on the base | [PlayProof](https://builder.aws.com/content/3K9SDVqPllv4HmlKgVVupkP2x8N/the-lighthouse-that-wouldnt-turn-building-an-ai-game-studio-that-plays-its-own-games) and [GameLogicBench](https://arxiv.org/abs/2609.21562) (mutant and hands-off checks: a test that passes without the change proves nothing); test-first from our own CLAUDE.md | Kept: fail-on-base. Changed: a worker-side tool and prompt rule; the gate's enforcement is T-47's |
| Finish refused until check and demo pass (Stop hook) | Claude Code [hooks](https://code.claude.com/docs/en/hooks) (`Stop` with `decision: block` makes the agent continue), Anthropic's [harness design post](https://www.anthropic.com/engineering/harness-design-long-running-apps) (verify before claiming done) | Kept: block with a reason. Changed: at most 3 refusals, then the harness records the attempt and repairs |
| Repair, don't restart; structured feedback; about 5 rounds | [OpenGame](https://arxiv.org/pdf/2604.18394) (Debug Skill and repair rounds; gains plateau around 5 rounds) and [CodeMonkeys](https://arxiv.org/html/2501.14723v1) (iterate on the same candidate with execution feedback) | Kept: continue the failed copy, measured-vs-expected feedback, 5 rounds. Changed: restarts capped at 3, build failures still restart |
| Kit cheat-sheet cards | Summer Engine templates' `agentBrief` (MIT) and Summer's skills; GameDevBench (agents fail on engine-specific structure) | Kept: scene tree, actions, how to extend. Changed: one short card per kit in the repo, injected into lead and worker prompts |
| Failure memory on disk | [OpenGame](https://arxiv.org/pdf/2604.18394)'s living debug protocol (what failed and why, read before the next try), applied per task; no source does exactly this, so the one-line reason is in decision 0054b | Kept: write after every try, read before the next. Changed: per task, labelled outcomes and hypotheses, carried across sprints |
| Debug log fed before attempt 1 | [OpenGame](https://arxiv.org/pdf/2604.18394)'s pre-execution checks and living debug protocol (decision 0003) | Kept: the same log. Changed: word-overlap ranking because signatures are error regexes |
