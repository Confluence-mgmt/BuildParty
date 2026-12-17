# 0004: Studio harness (lead, workers, sandbox, judge)

- Status: accepted (T-05)
- Date: 2026-12-17
- Decided by: T-05 worker, per the T-05 brief and 0001

## Context

The product needs an engine room: given a task on a game folder, a lead plans,
workers edit isolated copies, checks run, a judge scores what a player would
see, and only passing work lands. 0001 says borrow the Genex Loop pattern.
T-03 vendored Genex's Godot plugin (`vendor/genex/`), not its Loop sources,
so T-05 ports the pattern, not the code.

## Decision

Code in `server/harness/` (TypeScript, Node 20+). The brief said `app/harness/`;
the repo map puts services under `server/` and the task file names
`server/harness/`, so it lives there.

| Piece | What we built | From Genex |
|---|---|---|
| Lead | Claude Agent SDK, `claude-opus-5-5`, read-only tools (Read, Glob, Grep), JSON plan via structured output: summary, steps, acceptance | Lead plans, workers do |
| Workers | Claude Agent SDK, `claude-sonnet-5-5`, tools Read, Write, Edit, MultiEdit, Glob, Grep only (no shell, web or sub-agents); SDK `maxTurns` and `maxBudgetUsd` set from the budget | Worker per task |
| Worker copy | Folder copy per attempt (minus `.godot/`), merged back file by file only after checks and judge pass | `worker_start` / mark-used, but copies instead of git worktrees (a game folder is not always its own repo yet) |
| Tool guard | `canUseTool` and a `PreToolUse` hook both call one guard: writes only inside the copy (symlinks resolved), reads only in the copy and `.claude/skills` | ProcessSandbox idea, applied to tools |
| ProcessSandbox | Every spawned process: wall-clock timeout (kills the process group), `prlimit` CPU seconds and address space, network `none` (own empty network namespace via `unshare -rn`) or `allowlist` (local proxy that only forwards listed hosts), all logged | ProcessSandbox |
| Health check | `scripts/ci/check.sh <copy>` (T-02: import, GUT, Web export, screenshot) plus Genex's `genex_check.gd` whole-project load, in the sandbox with no network. Godot, templates and GUT install first, outside the sandbox | Genex check tool |
| Judge | One Messages API call, `claude-opus-5-5`, structured output. Input type has no diff field: acceptance list, GameSoul, screenshots, run log tail. Refusal or no parse fails closed | Judge |
| Stuck rule | At most 3 attempts; each failed attempt's reason (checks log tail or judge reasons) is the next attempt's feedback; then a failure report | Retry with feedback |
| Budget | Per-task USD and turn caps, per-worker caps no larger than what is left; overruns are not merged; totals by role in the result | Budget caps |

Agent prompts live in `server/harness/agents/<role>/AGENT.md` (lead,
gameplay-programmer, judge). Front matter names the model and skills; skills
are inlined from `.claude/skills/<name>/SKILL.md` (T-03).

The CLI `harness run --game <dir> --task "<text>"` prints a JSON result
(status, plan, attempts, verdict, merged, cost, artifacts, failure report) and
writes it with diffs and logs to `build/harness/<run id>/`.

## Guesses and limits (check these)

- Motion can't be judged from one still, so the lead plans a GUT test named
  after the behaviour and the judge reads test results in the run log. A
  multi-frame capture (Genex `play with keys` with `shots=`) is a better
  follow-up.
- GitHub's Ubuntu 24.04 runners block unprivileged user namespaces, so in CI's
  `test` job network `none` falls back to dead proxy variables and is recorded
  as `unisolated`. The live workflow turns the AppArmor switch off so it is
  enforced there. `requireNetworkIsolation` makes it mandatory.
- `allowlist` mode is cooperative (proxy variables), not enforced by the
  kernel. Enforcement needs a network namespace with a forwarding proxy.
- The 16 GB address-space cap is a guess that worked for Godot 4.6.3 headless
  checks locally.
- The worker process itself (Claude Code) is not under `prlimit` or a
  namespace: it needs the API. Its tools are what we confine.
- Workers can edit tests. CLAUDE.md forbids weakening tests; a later gate
  (T-07 reviewer) should flag deleted or weakened tests in the diff.
- Judge cost is priced from token usage at list prices; lead and worker cost
  come from the Agent SDK.

## Consequences

- CI needs no API key: every role sits behind an interface with fakes.
- The live end-to-end test (`make harness-live`) needs `ANTHROPIC_API_KEY`.
  Its workflow is drafted in `server/harness/ci/harness-live.yml` and goes in
  `.github/workflows/` once a task or Mike may edit `.github/`.
