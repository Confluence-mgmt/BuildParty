# Harness

## What it does

The studio harness turns one task on a game folder into a merged change: a
lead plans, a worker edits its own copy, checks and gates run, a judge or the
reviewer scores what a player would see, and only passing work lands. At most
3 attempts, each with the last failure as feedback.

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

## How to test it

- `make harness-test` (fake models, real sandbox). `make studio` and the
  `studio.yml` workflow run a whole game from a prompt.
- Live: `make harness-live` and `harness-live.yml` (paid; log every run in
  [spend-log](../spend-log.md)).

## Limits

- Worker reliability is the biggest gap: in the 14 paid live runs only 1 task
  was accepted (T-08b batch 6; batch 7 accepted 0 of 15). T-47 (real workers in the party) and T-54
  (reliability fixes) work on it.
- Process isolation for party game code is being tightened (T-26c).

## Borrowed from

Genex Loop pattern (MIT): lead plus workers, worker copies, judge, health
check, ProcessSandbox. Ported, not copied (see 0004).
