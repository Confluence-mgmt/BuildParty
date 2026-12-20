# AI workers in the party

## What it does

Turns an approved lane task, a call-out fix or a playtest follow-up into a
real change in the party's live game, made by Claude workers (T-47). One
setting picks who builds:

| `BP_WORKERS` | Key | `NODE_ENV` | Mode |
|---|---|---|---|
| `real` | set | any | real Claude workers |
| unset | set | `production` | real |
| `real`, or unset in `production` | none | any | **paused**: "AI building is paused" |
| `dry` | any | any | dry stand-ins, $0 |
| unset | any | not `production` | dry |

The mode is logged at boot (`[buildparty] workers: ...`), per party, and on
every run (`[workers] real P-02 ...` or `[workers] dry ...`), and shown on
the admin health page (`/admin/health`, a "Workers" tile; a red banner when
paused). CI and local runs without a key are dry.

## How it works

The real path, per task:

1. **Plan lint** (`server/agents/producer/src/planlint.ts`). Every
   acceptance check gets an evidence type: `demo:` (an input-demo
   expectation), `shot:` (a labelled screenshot), `probe:` (a measured node
   property), `test:` (a named test) or `visible:` (any screenshot). Code
   maps what it can; one Haiku call per plan rewrites the rest; a check
   still unmapped is rejected ("music started" becomes a `probe:` on the
   music node; "feels fun" is rewritten or rejected). Size limits: 3 to 8
   tasks per sprint, at most 4 files and 5 checks per task. The Producer's
   prompt carries numeric examples and returns `mechanic` and `files` per
   task. A model plan the lint must cut falls back to the rule plan.
2. **Usage guard.** Plan tasks go through the realize session's
   `admitted(meteredRunner(...))` (T-32c); real call-out fixes go through
   `admitted` too. At the allowance a task waits ("paused until building
   resumes"), never fails, and starts when usage allows.
3. **Merge queue.** `queuedRunner` (T-26) gives the run a copy of the live
   game, rebases the result on other lanes' merges and puts it live (T-20).
4. **Real runner** (`server/app/src/workers.ts`). Each run is a child
   process, `server/app/src/worker-main.ts`, with only `workerEnv()` (`server/app/src/worker-env.ts`): a
   fixed allow list plus the model key, never the app's secrets. It runs in
   its own process group with a wall-clock limit (`WORKER_WALL_MS`, 20
   minutes; the live world e2e uses 12): past it the whole group is killed
   and the task fails with "the worker ran out of time", so a hung worker
   never holds the merge queue. **Friends first (T-98,
   `server/app/src/friend-first.ts`):** while a friend's own change (a
   `t-` task: call-out, request, follow-up) runs, the party's running plan
   task workers are paused (SIGSTOP on the child and every process under
   it, sandboxed tool runs included, read from `/proc`); they resume
   (SIGCONT) once no friend's change runs. The outer wall clock stops while
   paused, and so do the tool-run and check timeouts inside the worker
   (`server/sandbox/src/pausable.ts`, on only with `BP_PAUSABLE=1`, which
   the party sets for its worker children: the SIGCONT that ends a stop
   adds the stopped time, so a busy event loop never counts; each timer
   keeps a deadline in running time; used by `server/harness/src/sandbox.ts`
   and `server/sandbox/src/run.ts`; a stop is under-counted by at most half
   a second, but a stop that overlaps a blocked event loop also counts the
   blocked time). A plan worker waits at most 10 minutes in
   all (`MAX_PAUSE_MS`), then runs beside friends' changes. One queue per
   party (`friendsFirstFor`), shared by every runner of the party, kept for
   the process's life; a worker leaves it on exit (its pid may be reused
   after). Measured cause: T-96 clean series 2 run 2, a plan task and a
   friend's request started together on the 4-core runner and both hit the
   12-minute wall. Limits: timeouts inside Claude Code itself (model calls,
   its own tools) still see the pause and may retry; if the party server
   dies while a worker is paused, that detached tree stays stopped until
   the machine's cleanup. `friendsFirst: false` turns it off. The child
   (`server/app/src/realtask.ts`) refuses with exit 3 if T-26e's
   `workerIsolation()` fails or copies would be outside `/tmp` or `/data`,
   then runs the T-05 harness: Opus lead, Sonnet worker, the T-07 gates
   from the T-34 engine adapter (its checks and playtester run Godot through
   `sandbox.runGodot`), the code-first reviewer (T-54c; default
   since Dec 19, `BP_REVIEWER=classic` opts out), and the mutant check. Mechanic tasks are told to write the demo
   FIRST, before code. Failure memory: `<data>/attempts/<party id>` as
   `attemptsDir` (read by T-54b's harness).
5. **Mutant check** (`server/gates/src/pipeline.ts`, `mutantCheck`). After
   the demo passes, it is replayed on the unchanged game (a copy of the
   worker's copy with the change put back): all expectations passing there
   fails the playtest gate with "your demo passes without your change". A
   mechanic demo that presses keys is also replayed with no input; equal
   results fail it. Both run before the reviewer (no spend), and the result
   reaches the code-first verdict as evidence M1. **Since T-54e** the
   party's real workers run with `demoEvidence`: a mutant failure, or a demo
   that ran cleanly but failed its expectations, no longer rejects; it goes
   to the reviewer marked "not proof", and its D lines can't meet a
   criterion on their own. A demo that did not finish, rendered no frames,
   or logged errors still rejects at playtest. Decision
   [0054e](../decisions/0054e-infra-error-demo-evidence.md).
6. **Evidence on the Board.** A finished task's record: `changes` (the
   worker's summary as plain sentences, no code or paths), `evidence`
   (`mode` real or dry, up to 6 demo frames copied to
   `/play/<slug>/evidence/<task>/`, demo pass and fail counts, files
   changed), `progress` (one line). Dry tasks say `mode: "dry"`.

**First playable version (T-94):** with `FIRST_PLAYABLE_TASKS=n` (default
0, off; only with a live world behind the merge queue) the party publishes the game once the plan's first n tasks are done
with none failed (`RealizeSession.build({ after, onPlayable })`), says "The
first version is playable!", and opens requests and call-outs; the rest of
the plan keeps building and each task lands live through the merge queue.
After that, the plan waits before each task while a friend's own ask is
building (`yieldWhile`, at most 10 min each time), so friends' changes come
first. When the plan ends the party publishes again with the whole plan's verdict
("The rest of the plan is built and live", or the problems). The early page counts as good with tasks still to do
(`PlayBuilder.publish({ firstPlayable })`). Test:
`server/agents/producer/tests/scenarios.test.ts`.

**No key in production:** the paused runner answers every task with
`paused`; the adapter parks the task as todo, the lane line says it waits,
the host gets one notice (code `ai-paused`), call-outs answer with the same
words.

## How to test it

- `make app-test`: `tests/workers-mode.test.ts` (mode matrix, child
  environment, attempts folder per party, supervisor roots, exit 3 without
  isolation, demo-first text, plain changes) and
  `tests/workers-real.test.ts` (real mode end to end with mocked Anthropic
  clients: lead, worker in its copy, gates with the mutant check, reviewer,
  merge queue, live version, Board record; a static import walk proves no
  stand-in is reachable from the worker child; PartyAgents picks the real
  runner; dry is labelled; paused parks with the notice; a full allowance
  parks the task).
- `make producer-test`: `tests/planlint.test.ts`.
- `make gates-test`: `tests/mutant.test.ts`.
- `packages/board` tests: `tests/evidence.test.ts`.
- Live: see "Live validation" in [progress/T-47.md](../progress/T-47.md)
  and [spend-log.md](../spend-log.md).
- T-94 party runs: `BP_PARTY_RUN=<n> make world-e2e` runs scenario n of
  `app/web/tests/world-e2e/party-runs.json` ($0, scripted worker); live,
  `party-run.txt` holds n and `make live-world-live` builds the first version
  and makes every request with real workers. Results in
  [progress/T-94.md](../progress/T-94.md).

## Limits

- Call-out tasks do not get a Board evidence record yet (the call-out router
  owns their status); plan and follow-up tasks do.
- Paused tasks resume when the party server restarts with a key (the next
  sprint or a host resume re-queues them); there is no live "key arrived"
  hook.
- Frames copied under `/play/<slug>/evidence/` go when the play folder is
  rebuilt from scratch.
- The failure-memory end to end (a second sprint sees the first sprint's
  notes) needs T-54b's harness (PR 93); this task wires the folder and keeps
  it per party.
- The `test:` evidence type is accepted only for a named test; the reviewer
  never sees test output, so the lint prefers rewriting to demo or visible.

## Borrowed from

| Mechanism | Source | Kept / changed |
|---|---|---|
| Evidence contract before coding | Anthropic, [harness design for long-running apps](https://www.anthropic.com/engineering/harness-design-long-running-apps) ("sprint contract"); PR 70 (T-08b) | Kept: agree on how done is verified before work. Changed: a fixed set of evidence types our reviewer actually sees, linted per check |
| Mutant (base) replay | [GameLogicBench](https://arxiv.org/abs/2609.21562) (checkers validated against mutants) | Kept: a check must fail when the capability is removed. Changed: the "mutant" is the unchanged game, replayed with the task's own demo |
| Hands-off replay | [PlayProof on AWS](https://builder.aws.com/content/3K9SDVqPllv4HmlKgVVupkP2x8N/the-lighthouse-that-wouldnt-turn-building-an-ai-game-studio-that-plays-its-own-games) (play twice, with controls and hands-off) | Kept. Changed: only for mechanic demos that press keys |
| Demo first | [GameCraft-Bench](https://tongxuluo.github.io/gamecraft-bench-website) (agents submit replayable input traces); test-first practice | Kept: the replayable trace is written before the code |
| Code decides, model judges the rest | PlayProof ("agents create, code decides"); [CodeMonkeys](https://arxiv.org/html/2501.14723v1) (deterministic selection) | Kept: the mutant check runs in code before any reviewer spend; since T-54e its failure is evidence for the reviewer, not a reject |
| Small tasks | Rosebud and Astrocade practice (one small change per turn), research RS-5 | Changed: numeric caps (3 to 8 tasks, 4 files, 5 checks) from our batch data |
| Real worker in a sandboxed child | Genex Loop (MIT, ProcessSandbox) and T-26c/T-26e | Kept: workers only in the jail; added a fixed environment allow list for the child |
| Failure memory per party | OpenGame (living debug protocol), T-54b | Kept: notes carried across attempts; changed: one folder per party, outside every sandboxed folder |
