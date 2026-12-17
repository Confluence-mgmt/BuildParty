# 0003: Debug protocol (borrowed from OpenGame's Debug Skill)

- Status: accepted
- Date: 2026-12-17
- Decided by: T-03 worker, following the stack decision in 0001 (OpenGame Debug Skill for the debug loop)

## Context

Generated games break in the same few ways again and again. OpenGame
(<https://github.com/leigest519/OpenGame>, Apache 2.0) keeps a living debug
protocol so each fix is learned once. Its code targets Phaser and TypeScript,
so we take the protocol, not the code. Its README and seed entries are
vendored unchanged in `vendor/opengame/agent-test/debug-skill/` for reference.

## The protocol in one page

Every failure becomes one **entry** with three parts:

| Part | What it holds | Example (Godot) |
|---|---|---|
| Signature | Stage (`import`, `check`, `run`, `export`, `playtest`), an error code or short name, a message pattern (regex) and a file glob | `check` · `ParseError` · `Could not resolve super class path "(.+)"` · `**/*.gd` |
| Cause | One or two sentences on the root cause, not the symptom | A script `extends` a file that was renamed or never written |
| Fix | Fix type (`edit`, `config`, `create`, `delete`, `shell`), what to do, and how it was verified | Create the base script or fix the path; verified by a clean `genex_check` run |

Two kinds of entries:

- **Reactive**: matched against an error after it happens. The debugger
  agent matches the signature first and applies the known fix; only an
  unmatched error goes to free-form diagnosis.
- **Proactive**: a cheap consistency check run before the build (for Godot:
  every `res://` path in scenes and scripts exists, every input action used is
  in `project.godot`, the main scene is set, autoload paths exist).

The loop, per change: validate (proactive checks), then import, check, run,
and on each failure diagnose (match a signature or reason it out), repair,
re-verify, and record. An entry is recorded only after its fix is verified.
Recording an entry that already exists bumps its count and adds the project.

**Generalize**: when three or more entries share an error code, merge them into
a **rule**: a proactive check the validator runs on every future project.
That is how the protocol improves without anyone editing it by hand.

Safety, kept from OpenGame: never reinstall dependencies or delete caches to
"fix" a code error; `shell` fixes are logged, not run automatically; go to the
file and line in the message first; never make random changes.

## Where it lives in BuildParty

- `docs/debug-log.md`: the log, one table row per entry (this format). The
  debugger agent (`.claude/agents/debugger.md`) reads it before diagnosing
  and appends to it after a verified fix.
- Rules (generalized entries) go in the same file under "Rules" until T-07
  turns them into executable checks.
- Machine-readable form, if T-05 or T-07 needs one, follows OpenGame's
  `protocol.json` entry shape (`vendor/opengame/agent-test/debug-skill/seed-protocol/protocol.json`):
  `id`, `kind`, `signature{stage,errorCode,messagePattern,fileContext}`,
  `rootCause`, `fix{type,description,patch}`, `occurrences`,
  `contributingProjects`.

## Consequences

- Tasks that depend on this: T-05 (harness debug loop), T-07 (gates).
- Not taken: OpenGame's Phaser seed entries, runner, validator and LLM
  diagnoser code. We write Godot versions when T-05/T-07 need them.
