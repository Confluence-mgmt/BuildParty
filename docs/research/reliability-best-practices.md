# How AI game agents get reliable results, and what we change

Task T-91, written 2026-12-19. Research only: no code changed. Scope: why our
real workers build correct changes that never go live, what teams and papers
that already measure this do, and at most 8 changes ranked by result per unit
of effort. No feature ideas.

## The problem in numbers (our repo)

| Number | Value | Source |
|---|---|---|
| Live idea-to-play, last batch | 0 of 15 tasks accepted (batch 7); best ever 1 of 16 | [spend-log.md](../spend-log.md), [progress/T-08b.md](../progress/T-08b.md) |
| Eval pass@1 (gates accept and hidden verifier passes) | 50% (13 of 26) | [worker-eval-results.md](../worker-eval-results.md), run 50216997114 |
| Eval solved (verifier passes on the last attempt, any gate verdict) | 100% (26 of 26) | same |
| Gates precision / recall vs the verifier | 100% / 21% (48 of 61 correct attempts rejected) | same |
| Where the 13 failed tasks stopped | 10 at the playtest gate (mostly the worker's own demo checks), 3 at the LLM reviewer | same |
| T-54b sweep (worker eyes) | 0 of 26, every attempt `self_check_failed`: the worker's own `check()` could not reach Godot in the eval runner; verifier solved 26 of 26 | PR 93, `docs/progress/T-54b.md` on its branch |
| T-47 live run 2 | refused in 2 s: the worker child's user-namespace probe failed on the runner | [progress/T-47.md](../progress/T-47.md) |
| Paid live batches 1 to 5 | each failure was harness or environment, not the worker (sandbox never started, leak report counted as error, bind order, title menus) | [progress/T-08b.md](../progress/T-08b.md) |

**Reading.** The workers write correct code. Two things stop it from going
live: (1) our gates reject correct work, mainly because a test the *worker
itself* wrote fails; (2) infrastructure failures are scored as worker
failures, so most paid runs measured our plumbing, not the product. Neither
is fixed by more worker features.

## What the field does

1. **Graders that decide must be deterministic and owned by the evaluator,
   not by the agent.** Anthropic: "choose deterministic graders where
   possible, LLM graders where necessary"; grade the outcome, not the path
   ([Demystifying evals for AI agents](https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents)).
   GameDevBench verifies with Godot unit tests, no LLM judge
   ([arXiv 2602.11103](https://arxiv.org/html/2602.11103)). GameLogicBench
   checks runtime state at every tick with tolerance bands, no model in the
   scoring path ([arXiv 2609.21562](https://arxiv.org/pdf/2609.21562)).

2. **Agent-written tests are observation, not proof.** Across SWE-bench
   Verified, whether an agent writes tests does not change whether it
   resolves the task (Claude Opus 4.5: tests in 84% of solved and 79% of
   unsolved tasks; forcing or removing tests flipped no significant outcome)
   ([arXiv 2602.07900](https://arxiv.org/html/2602.07900v2)). Even
   human-written tests are often unfair: 61% of sampled SWE-bench tests could
   reject valid solutions, and 68% of tasks were dropped to make Verified
   ([OpenAI](https://openai.com/index/introducing-swe-bench-verified/)).
   A test that blocks merges must itself be validated.

3. **Agent demos count only as evidence, never as a gate on their own
   assertions.** SWE-Game runs agent demos from a fresh launch and credits
   them only when the outcome does not also happen with no input; the
   decision comes from evaluator-owned probes bound to semantic roles
   (`gb_player`, `gb_hazard`), not node paths
   ([arXiv 2609.33678](https://arxiv.org/pdf/2609.33678)). GameCraft-Bench
   replays the agent's input traces and scores the frames with a hidden
   rubric; missing or bad traces were the top failure
   ([arXiv 2606.17861](https://arxiv.org/pdf/2606.17861)).

4. **LLM / VLM judges are weaker than code and must be calibrated.**
   SWE-Game, against human labels: executable checks 92.6% balanced accuracy,
   video VLM judge 78.4% (use code for behaviour, VLM for looks). VLMs flag
   17.8% of clean game screenshots as glitched
   ([VideoGameQA-Bench](https://arxiv.org/html/2505.15952v1)). Anthropic's
   long-running harness: "Out of the box, Claude is a poor QA agent"; the
   evaluator was tuned over several rounds by reading its logs against the
   author's judgment ([Harness design for long-running apps](https://www.anthropic.com/engineering/harness-design-long-running-apps)).
   Give the judge an "unknown" exit and one judge per rubric dimension
   (Demystifying evals).

5. **Infrastructure noise is a first-class failure class.** Resource limits
   alone moved Terminal-Bench 2.0 by 6 points and produced 5.8% infra errors
   at strict limits; report and separate them
   ([Anthropic, infrastructure noise](https://www.anthropic.com/engineering/infrastructure-noise)).
   "A 0% pass rate across many trials usually signals a broken task, not an
   incapable agent" (Demystifying evals). Our T-54b 0 of 26 is exactly that.

6. **The agent runs and sees its own change, with the same tools the gate
   uses.** Summer's harness: `summer_play` then `summer_get_debugger_errors`
   in the same turn, property names checked against the engine registry,
   edits refused when the file drifted
   ([Summer agent harness](https://www.summerengine.com/blog/engine-native-ai-agent-harness)).
   GameDevBench: screenshots plus runtime video raised pass@1 41.1% to 52.0%
   (GPT-5.4) and 28.8% to 34.8% (Sonnet 4.5). GameCraft-Bench: the best
   models inspected the rendered screen 14 to 21 times a task; tool-call
   volume itself did not correlate with score (r = 0.016).

7. **Agree the checks before coding.** Anthropic's harness has generator and
   evaluator agree a "sprint contract" (what will be built and how it is
   verified) before each sprint, with hard thresholds per criterion. Our
   batch 6 and 7 failures include criteria nothing could check (log lines,
   GUT output).

8. **Spend retries on fresh samples, repair only with good feedback.** At
   equal budget, self-repair is not reliably better than resampling; repair
   wins when the feedback is accurate (stronger model or human), and GPT-4's
   own feedback was wrong in 32 of 80 cases
   ([Olausson et al., ICLR 2024](https://arxiv.org/pdf/2306.09896)).

9. **Validate the checks themselves with mutants.** GameLogicBench: final-state
   checks let 35% of mutants through, preview-only checks 76%; mutant audits
   found 24 missing checks. We already have a mutant check (T-47); the same
   tool should audit our gates.

## Ranked changes (at most 8)

Expected effects are estimates from our own baseline numbers; each is
confirmed or killed by the $0 replay in change 2 before any paid run.

| # | Change | Evidence | Expected effect | Effort |
|---|---|---|---|---|
| 1 | **Separate infra failures from worker failures, everywhere.** Any check with an empty error, a missing Godot binary, a failed sandbox probe or exit 70 is `infra_error`: it aborts the run before spending (eval, studio and party), never counts as a worker attempt, and the harness, eval and live path all run one shared $0 preflight (`check` on the base game through the exact engine config the gates use) on the same runner first. | Field 5; T-54b 0/26, T-47 run 2, batches 1 to 6 | Turns the T-54b sweep from 0% back to a real number (baseline 50% or better); stops paying for runs that test plumbing. No direct pass@1 gain, but every later number becomes trustworthy. | S, $0 |
| 2 | **A $0 replay loop as the acceptance test for every gate change.** Store every attempt's copy, demo and bundle with its verifier label (the 61 correct plus the incorrect baseline attempts); `make gates-replay` re-runs only the gates (no model calls for code gates) and prints precision / recall vs the verifier, plus pass^2 on repeated runs. No gate PR merges and no paid sweep starts unless recall goes up and precision stays at least 95%. | Field 1, 9; Demystifying evals ("read the transcripts") | Feedback in minutes for $0 instead of a $11 to $15 sweep per idea; kills wrong gate ideas before they cost a run. | S to M, $0 (the T-54c rejudge workflow already replays reviewer bundles; extend it to playtest) |
| 3 | **Worker demos become evidence, not a gate.** A failed expectation in the worker's own demo no longer rejects. The demo is replayed from a fresh launch; it gives frames and measured values to the reviewer and counts as proof of a mechanic only if its outcome differs from the no-input and base-game replays (the T-47 mutant check). The gate rejects on crashes, errors, the soak run and the harness-owned probes (change 5). | Field 2, 3; 10 of 13 failed tasks stopped on demo checks | Biggest single lever. Upper bound: the 10 playtest-rejected tasks were all solved, so pass@1 50% toward about 85%; realistic +20 to +30 points. Precision risk is measured in change 2. | S |
| 4 | **Code-first reviewer as the default, LLM only for looks with an "unknown" exit.** Turn on `BP_REVIEWER=code-first` (T-54c, built and wired); the model judges only what code can't (does it look like the style, is it blank), each dimension separately, and "unknown" or a borderline look score becomes a note, not a rejection. Calibrate on the stored bundles (change 2) with recall weighted heavily. | Field 4; 3 of 13 failures at the reviewer, reviewer recall 68% | +5 to +10 points pass@1 (up to the 3 reviewer-rejected tasks); fewer model calls per attempt. | S, $0 to calibrate (rejudge), already built |
| 5 | **Harness-owned probes bound to roles, not worker-chosen node paths.** Kits declare roles (player, goal, hazard, score, door) as groups; the gate ships a small probe library (wait until a role exists, value within a tolerance band, checked every tick over a window) that the planner's checks select from. The worker's demo supplies inputs only. | Field 1, 3; SWE-Game roles, GameLogicBench ticks and tolerance; our `Players/1 not found at 0 ms`, bool vs number, `_find_player` (T-54d) | Removes the whole class of timing and path failures for both demos and gates; keeps precision while change 3 relaxes recall. +5 to +10 points on mechanic tasks (today 20%). | M |
| 6 | **One check config for the worker and the gate.** The worker's `check`, `run_demo` and `screenshot` tools (T-54b) call the very same engine object, prepared checks and probes the gates use, so "passes for the worker" means "passes the gate". Then re-sweep once. | Field 6; T-54b bug (SelfCheck used `engineFor(gameDir)` without the eval's prepared checks) | Unblocks T-54b's measurement; literature says +6 to +11 points from seeing the running game. | S, then one sweep about $15 |
| 7 | **Checkable contract before coding.** Each plan task's acceptance must be a list of probe-library checks plus look notes; the planner's output is linted and anything not checkable is rejected at plan time, not at the gate. The worker gets the exact checks it will be judged by. | Field 7; batches 6 and 7 (log-line criteria, off-by-a-cell demos) | Live path: removes the "criteria nobody can check" rejections; no effect on the eval (its tasks are fixed). | S to M (plan lint exists in T-47; extend to the studio planner and lead) |
| 8 | **Resample before repair.** Spend the first retry on an independent fresh attempt (or two in parallel, gates pick), and repair only when the gate gives concrete measured feedback (a failing probe and its value), not a reviewer opinion. Cap repairs at 1. | Field 8 | Small, mostly fewer turns per accepted change; measure as pass@1 at equal cost. Do last. | S |

**Not on the list (looked at, no result evidence):** more worker roles or
profiles, longer turn caps (tool volume did not correlate with score),
stronger worker models (solved is already 100%), and more live batches
before changes 1 to 4 land.

## Recommended order

1. Change 1 and change 2 first (both $0): measurement we can trust, in
   minutes.
2. Changes 3 and 4 (both small, mostly flags and gate logic), each accepted
   only when the replay shows recall up and precision at least 95%.
3. Change 6, then one paid sweep (about $15) to confirm on fresh attempts.
   Target: pass@1 at least 75%.
4. Change 5 and 7, then the first live idea-to-play batch through the eval
   harness (about $10 to $15). Target: at least 2 of 3 ideas with most tasks
   live.
5. Change 8 only if cost per accepted change matters after that.

## Sources

- Anthropic, [Demystifying evals for AI agents](https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents)
- Anthropic, [Infrastructure noise in agentic coding evals](https://www.anthropic.com/engineering/infrastructure-noise)
- Anthropic, [Harness design for long-running apps](https://www.anthropic.com/engineering/harness-design-long-running-apps)
- [Rethinking the value of agent-generated tests](https://arxiv.org/html/2602.07900v2) (arXiv 2602.07900)
- OpenAI, [Introducing SWE-bench Verified](https://openai.com/index/introducing-swe-bench-verified/)
- [GameDevBench](https://arxiv.org/html/2602.11103) (arXiv 2602.11103)
- [GameCraft-Bench](https://arxiv.org/pdf/2606.17861) (arXiv 2606.17861)
- [GameLogicBench](https://arxiv.org/pdf/2609.21562) (arXiv 2609.21562)
- [SWE-Game](https://arxiv.org/pdf/2609.33678) (arXiv 2609.33678)
- [VideoGameQA-Bench](https://arxiv.org/html/2505.15952v1) (arXiv 2505.15952)
- [Off-the-shelf autonomous agents for game playtesting](https://arxiv.org/pdf/2611.31570) (arXiv 2611.31570): best playtest-agent bug recall under 65%, so agent playtesters triage, they don't gate
- Olausson et al., [Is self-repair a silver bullet for code generation?](https://arxiv.org/pdf/2306.09896) (ICLR 2024)
- Summer, [Engine-native AI agent harness](https://www.summerengine.com/blog/engine-native-ai-agent-harness) (vendor page, not independently verified)
- Rosebud and Astrocade publish no engineering detail on verification
  ([Rosebud engineering index](https://lab.rosebud.ai/engineering) has
  titles only), so nothing is borrowed from them here.
