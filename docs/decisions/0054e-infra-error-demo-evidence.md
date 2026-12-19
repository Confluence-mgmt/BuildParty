# 0054e: infra_error never counts against a worker; a worker's demo is evidence, not a gate

Date: 2026-12-19. Task: [T-54e](../tasks/T-54e-infra-error-demo-evidence.md).

## Context

The eval's hidden verifier solved 26 of 26 tasks in both sweeps, yet pass@1
was 50% (baseline) and 0% (T-54b branch). Every loss was our machinery:
tools that could not reach Godot, and gates rejecting correct changes on the
worker's own badly written demo expectations. The field's practice (research
PR 124, docs/research/reliability-best-practices.md): separate
infrastructure failures from agent failures and never charge them to the
agent; let code decide only hard facts; treat agent-written tests as
evidence for a judge, since agents write wrong tests often.

## Decision

1. **infra_error.** A tool run that throws or fails with no error line is
   infrastructure. It is logged, it never blocks a finish, and the gates
   (with their own, working checks) judge. Sweeps preflight the tools at $0
   and exit 70 before spending when they cannot run.
2. **One engine config.** The worker's tools use the Godot binary and
   isolation setting the gates' checks resolved.
3. **Demos are evidence.** Under `demoEvidence` (eval and party real
   workers), a demo that ran cleanly but failed expectations, or that proves
   nothing (mutant check), goes to the reviewer with a "not proof" note; it
   is a `should` fact in the code-first verdict. A demo is proof only when it
   passes and differs from the base and hands-off replays. Errors or a crash
   in the demo still reject.
4. **Replayer leniency** where intent is unambiguous: flags as 1/0, a
   point check retries for 1 s for a node that spawns late.

## Consequences

Recall should rise sharply (8 of 13 baseline misses were demo checks). The
risk is precision: the eval has almost no wrong attempts (1 true negative of
62), so a sweep cannot measure precision well. The reviewer and the
no-errors/no-crash/blank-frame hard facts still stand. A wrong-change eval
set (mutants as tasks) is the follow-up that measures precision.
