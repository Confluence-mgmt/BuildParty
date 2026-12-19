# 0047: real workers in the party (BP_WORKERS, evidence contract, mutant check)

Status: accepted (T-47, Dec 18 2026). Task: [T-47](../tasks/T-47-real-workers.md).
Feature page: [AI workers in the party](../features/ai-workers.md).

## Decision

- **One switch, `BP_WORKERS = real | dry`.** Real when `ANTHROPIC_API_KEY`
  is set and `NODE_ENV=production` or `BP_WORKERS=real`. Asked for real with
  no key: **paused** (tasks wait as todo, the host gets "AI building is
  paused" once, the admin health page flags it, nothing crashes). Otherwise
  dry: T-15's stand-ins, labelled dry in the log and on every task's
  evidence. An explicit `BP_WORKERS=dry` wins even in production. A dev
  laptop that has a key stays dry unless asked (no surprise spend).
- **Real tasks run in a child process with a fixed environment.**
  `server/app/src/worker-main.ts` gets only `workerEnv()`: a fixed allow list
  (PATH, HOME, proxy and CA vars, GODOT, a named list of BP_ settings) plus
  the model key. Nothing matches by prefix or pattern, so `LD_PRELOAD`,
  `BASH_ENV`, `NODE_OPTIONS`, app secrets and anything a model or party
  content could name never reach it. Inside the child, T-26e's
  `workerIsolation()` must pass (else exit 3), copies live under the
  supervisor's roots (`/tmp`, `/data`), and every Godot run is the engine
  adapter's (T-34), which goes through `sandbox.runGodot` (T-26c).
  `--allow-unisolated` is never used on this path.
- **Evidence contract.** Every acceptance check carries one evidence type:
  `demo:`, `shot:`, `probe:`, `test:` (a named test) or `visible:`. The plan
  lint maps checks by code first; checks it can't map go to Haiku once per
  plan; checks still unmapped are rejected. Audio checks become a `probe:` on
  the audio node. The harness gets `"<type>: <check>"`, so the reviewer
  judges each check against the evidence it names; the Board keeps the
  plain words.
- **Size limits (RS-5).** 3 to 8 tasks per sprint (extra tasks wait for the
  next sprint), at most **4 files** per task, at most 5 checks. N = 4 from
  batches 6 and 7: every accepted task touched 1 to 3 files, and the
  rejected multi-feature tasks planned 5 or more. A model plan the lint must
  cut falls back to the rule-based plan.
- **Mutant check in the gates, opt-in per pipeline** (`mutantCheck`). The
  party's real gates turn it on; dry fakes and older callers keep today's
  gates. The base replay runs on a copy of the worker's copy with the change
  put back (same imports and CI addon, so only the change differs). The
  hands-off replay runs only for mechanic tasks whose demo presses keys.
- **Failure memory per party** at `<data>/attempts/<party id>`, passed to the
  harness as `attemptsDir` (T-54b, PR 93, reads it). Never under a game
  folder or a worker copy.
- **Call-out fixes** in real mode go through the same usage admission
  (`admitted`) as plan tasks.

## Why (mechanisms without a cited source)

- Hands-off replay skipped for demos with no inputs: a passive change (a
  slower critter) has no input to remove, so its demo would always equal
  the hands-off run; the base replay already proves it checks the change.
- Unknown checks become `visible:` when no model is configured (tests,
  rules-only plans): rejecting every plain observable sentence without a
  model would empty T-06's own rule plans.
- Rule plans the lint would leave invalid (fewer than 3 tasks) go ahead with
  code's tags rather than no plan: the party never stalls on the lint.

## Consequences

- Party plans and harness calls carry `mechanic`, `evidence` and `files`
  (the party plan schema allows them).
- The Board's Task gains `progress`, `changes`, `etaMin` (shared with UI-4)
  and `evidence` (mode, frames, demo counts, files).
- `/api/admin/health` reports `workers` (mode, paused, reason).
