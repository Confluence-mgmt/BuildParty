# T-47: real AI workers build the game inside a party

Status: in progress (PR for T-47). Copied from the planner brief
(build-process/m5/T-47.md); standing rules 8 and 9 apply (progress in
[docs/progress/T-47.md](../progress/T-47.md), never PROGRESS.md).

Repo: Confluence-mgmt/BuildParty ONLY. Set BP_TASK=T-47. Allowed protected paths: none.
Next wave after T-34. Start after T-34 (engine adapter), T-26c (isolation launcher), T-26e (harness sandbox locked to its workspace) and PR 70 (T-08 thread, visible checks) merge. Best after PR 93 (T-54b worker tools) too. Both touch the spawn and merge-queue paths this task wires. Runs alongside T-48.

**SPEND RULE:** `ci` stays dry. Mike has now authorised up to $200 of total API credits for live testing (see STANDING-RULES.md). Live validation is part of this task. Log each run in docs/spend-log.md.

Files you own:

- the party → harness wiring (the producer/realize adapter that queues lane tasks, the in-party build queue);
- a workers mode config module;
- the in-party notices;
- the tests for these.

Go through the T-34 EngineAdapter and the T-26c `sandbox.runGodot` launcher. Don't edit their internals.

## Problem

Everything in a party works end to end except the actual AI change. The in-party build step still uses stand-in workers, and no setting turns the real T-05 harness workers on. That is the one gap between the demo and the product.

## Do

1. **Workers mode:** BP_WORKERS = real | dry.
   - Default to real when ANTHROPIC_API_KEY exists and NODE_ENV=production or BP_WORKERS=real.
   - Otherwise default to dry, which is what CI and local runs without a key use.
   - Log the mode at boot, and show it on the admin health page (T-39, if merged).
2. **Real path.** An approved lane task, a call-out task (T-21) or a playtest follow-up (T-16) goes to the real harness (lead, worker, gates via the EngineAdapter), then the merge queue (T-23), then live reload (T-20/T-20b). There are no stand-ins anywhere in that path when mode is real.
   - Workers run in the T-05 sandbox.
   - Every Godot run uses `sandbox.runGodot`.
   - Workers never receive app secrets (T-26b/T-26c rules).
3. **Dry path.** It keeps today's stand-ins, explicitly labelled dry in logs and in the PR evidence. The CI e2e tests use dry.
4. **Usage guard.** Real runs go through the T-32c budget recorder and admission control. When usage is exhausted, tasks park with a friendly notice (wording per T-48), never fail silently.
5. **No key in production.** The party shows "AI building is paused" to the host, the admin health page flags it, and nothing crashes.
6. **Evidence.** Each real task's PR-equivalent record (on the Board or task page) shows the worker's diff summary, the gate results and the demo frames (T-08c).

7. **Visible acceptance checks** (the main reason live batch 6 passed only 1 of 16 tasks). The lead or planner must write every acceptance check as something the reviewer can actually see in its evidence:
   - a T-08c demo expectation (state at a time);
   - a named test;
   - a state probe;
   - a screenshot-visible fact.
   Lint the plan: a check that maps to no evidence type is rewritten or rejected before work starts. The reviewer gets the check-to-evidence mapping and judges each check against its evidence. The T-08 thread's PR 70 does part of this. Rebase on it, and don't duplicate it; extend it to the in-party path.

8. **Evidence contract, party path** (research R4: the worker-reliability research (project files: research/worker-reliability.md)).
   - Every acceptance criterion carries an evidence type: `demo:<expectation>`, `shot:<label>`, `probe:<name>`, `test:<name>` or `visible:<fact>`. The plan lint (Haiku) rejects or rewrites any criterion with none.
   - Close PR 70's two party-path gaps: Producer plans still contain unverifiable checks such as "music started", and party harness calls pass no `mechanic` flag.
   - The worker writes the demo FIRST, before any code.
8b. **Task size limits** (art-and-roles research RS-5). The plan lint enforces one visible change per task, 3 to 8 tasks per sprint, and at most N files per task (pick N from the batch data, around 4). Put numeric examples in the Producer prompt. Larger tasks are split or rejected.
9. **Mutant check in the gates** (research R3, about $0).
   - Before the reviewer, replay the demo on the unchanged base game. If every expectation already passes, fail fast with "your demo passes without your change; check something only the new mechanic does".
   - Also run a hands-off replay (same duration, no inputs). A mechanic task whose demo results equal the hands-off results fails.

## From T-54b (PR 93, docs/progress/T-54b.md)

- **Worker tools exist.** Once PR 93 merges, assume T-54b's worker tools (check, run_demo, screenshot), the repair loop and kit cards are in the harness. Wire the party path to use them; don't rebuild them.
- **Failure memory across sprints.** When you wire runHarness with `submit` for party tasks, pass `attemptsDir` under the supervisor roots, one per party (for example /data/attempts/<party>), so failure memory carries across sprints and restarts. Keep it out of any directory the T-26c and T-26e sandboxes can read. Workers get only their own attempt notes, copied in.
- **Mutant check on the gate side is yours.** T-47 owns the gate-side mutant check: the task's demo must FAIL on the base build, and pass on the change. A demo that passes on the base, or equals the hands-off replay, fails the gate (item 9 and the tests below).

## Tests (all dry, mocked models)

- attemptsDir: a second sprint on the same party sees the first sprint's failure notes, and another party's notes are never visible.
- The mutant check: a demo that passes on the base fails the gate, and so does a demo that equals the hands-off result. A real mechanic demo passes.
- Party plans: "music started" style criteria are rejected or rewritten, and party harness calls carry the mechanic flag.
- A planner that outputs an invisible check (e.g. "feels fun") is rejected or rewritten by the plan lint. A visible one maps to evidence and reaches the reviewer.
- The mode selection matrix.
- In real mode with a mocked Anthropic client, an approved lane task runs the real harness code path end to end: lead plan, worker edit in a sandbox workspace, gates, merge queue, live patch. Assert that no stand-in module is imported or called (a spy or import guard).
- No key in production gives the paused notice, not a crash.
- An exhausted allowance parks the task.

## Live validation (part of this task now; within the $200 line)

Run one manual live party: 1 host plus 2 scripted friends on a starter kit, with 3 real lane tasks. Success means at least 2 of them land live with reviewer approval. Record the cost and time.

## Borrowed-method rule (Mike, Dec 17: "stop reinventing the wheel")

Every mechanism in this task must cite the proven open-source method or published research it copies, in docs/features/<area>.md under "Borrowed from". Give the source, the link, and what we kept or changed. Sources: Summer Engine (MIT repo, skills and Board), OpenGame (Debug Skill, repair rounds, hook ablation), Genex (Loop, judge, sandbox), GameDevBench, GameCraft-Bench, GameLogicBench, PlayProof, Anthropic's harness posts, CodeMonkeys (see the worker-reliability research (project files: research/worker-reliability.md) and art-and-roles.md). Mechanisms with no cited source need a one-line justification in the decision doc. The reviewer fails the PR if a mechanism has neither.

## Done when

- `ci` is green. The live validation has run (logged in docs/spend-log.md). docs/features/ai-workers.md is written. PROGRESS.md marks T-47 done.
