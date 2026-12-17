# T-08c: input demos so the playtester can see a mechanic work (dry only)

- Wave: after T-08b · Depends on: T-07, T-08b · Brief from the orchestrator (planner), copied here unchanged below

Repo: Confluence-mgmt/BuildParty ONLY. Set BP_TASK=T-08c. Allowed protected paths: none.

**SPEND RULE:** Build and test this DRY only.

- Mock every model in tests.
- Do NOT run harness-live, flow-live, or any suite that calls a paid API.
- Live studio runs are paused at $41.27 against Mike's $50 line.
- Live validation is a separate, Mike-funded step (see the end of this brief).

**Files you may touch:**

- the playtester gate and its fixtures in server/harness/ (the T-07 gate code only);
- the worker and playtester agent prompts in agents/;
- games/_shared/demo/ (new);
- the kit test fixtures.

**Files you must not touch:**

- server/livereload/ and games/_shared/reload/ (T-20);
- games/_shared/callout/ and the call-out router (T-21);
- server/mergequeue/ and the harness merge step (T-23).

If you need a hook in one of those, define an interface and leave it for that task.

## Problem

The reviewer rejects tasks because 10 s of random play never shows the new mechanic (a double jump, an enemy type, a pickup). Random input is the wrong evidence.

## Do

1. **Input demo format.** For each task that adds or changes a mechanic, the worker writes games/<slug>/.buildparty/demos/<taskId>.json. It contains:
   - a list of timed input events (action name, pressed or released, time in ms);
   - optional setup: spawn position, or a scene to load;
   - expectations, which are checkable state assertions at given times, e.g. player.y below a value, the enemy count, a score.
   Define the format with a JSON schema, and keep each demo to 30 s or less.
2. **Replayer.** games/_shared/demo/ gets an autoload that the playtester enables with `--demo <file>`. It injects the inputs on a deterministic tick, using a fixed physics step and a seeded RNG. It records screenshots at marked times plus a short frame sequence, evaluates the expectations, and writes a result JSON.
3. **Playtester gate.**
   - If a demo exists for the task: run it, attach its frames and expectation results to the evidence the reviewer sees, and fail the gate if any expectation fails.
   - If no demo exists for a mechanic-type task: fail with "add an input demo".
   - Keep random play as an extra crash and soak check.
4. **Prompts.**
   - Worker: a mechanic task isn't done without a demo that proves it.
   - Reviewer: judge the mechanic from the demo frames and expectation results, not from random play.
5. **Determinism.** The same demo on the same build gives the same result 5 times in a row. Test this.

## Tests (all mocked, no spend)

- Three fixture tasks on a kit (double jump, a pickup that raises the score, an enemy that dies on stomp): each has a demo that passes on the good build and fails on a broken build.
- Missing demo on a mechanic task: the gate fails with a clear message.
- The determinism test (5 identical runs).
- The reviewer, mocked, receives the demo evidence in its input. Check it with a snapshot of the payload.

## Done when

- `ci` is green with all the tests above.
- PROGRESS.md marks T-08c done (dry) and adds "Live validation pending: needs Mike's OK for about $5 to $10 of live studio runs".

## Live validation (NOT part of this task; for the coordinator)

Once Mike approves more spend, rerun the paused T-08 live studio dry runs with demos on. Success means at least 2 of 3 genres finish with reviewer approval.
