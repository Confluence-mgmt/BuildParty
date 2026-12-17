# 0006: Solo question flow and the `.buildparty/` brief

- Status: accepted
- Date: 2026-12-17
- Decided by: T-06 worker (choices marked as guesses in the T-06 PR)

## Context

M1 needs one person to go from a sentence to a brief and a build plan that
the harness (T-05) can run. T-08 wires it into the web UI; M2 turns it into
the buddy's script for groups. Later tasks depend on where the files live and
what shape they have.

## Decision

- **Engine, not chat.** The flow is a deterministic state machine
  (`server/flow/src/engine.ts`): fixed steps, each with options, a recommended
  default and a one-line why. Models only phrase questions (Sonnet) and
  polish the final brief (Opus). Without an API key the flow still works,
  so CI and offline runs need no key, and the guardrails can't be talked
  around.
- **Files live in `<game>/.buildparty/`**: `GameSoul.md`, `style-bible.md`,
  `plan.json`. Not Summer's `.summer/`; the harness already reads
  `.buildparty/GameSoul.md` first.
- **Markdown is the source of truth.** The brief is written for people to
  read and edit; `parseGameSoul` reads it back and
  `schema/gamesoul.schema.json` checks it. No hidden JSON copy.
- **plan.json maps one task to one `harness run`**: `task` goes to `--task`,
  each `acceptance` item to `--accept`. Acceptance checks are things the
  code-blind judge can see (a screenshot or the run log). `kit.setup` is the
  shell line that copies the template into the game folder; T-08 runs it
  before the first task, because workers have no network.
- **Kits are Summer templates that pass on our Godot** (TEMPLATES.md "yes",
  vendored or on-demand). Labels are our own words. Left out: the LAN
  multiplayer starter (M1 is solo) and the 900 MB card-battle kit.
- **Guardrails are code, applied to players and models alike**: named
  commercial games or IP get an original take; more than 3 mechanics, bigger
  scope, multiplayer and similar creep are cut to one sitting (about 10
  minutes) and parked under "Later". Model output that breaks a rule is
  dropped field by field, falling back to the draft.

## Consequences

- The IP list is a hand-kept list of unambiguous names; ordinary words that
  are also titles are left out to avoid false alarms. Subtler cases rely on
  the model prompts. Extend the list when a playtest finds a miss.
- Changing a GameSoul field means changing the schema, the renderer and the
  parser together (`server/flow/src/outputs.ts`); the round-trip test catches
  drift.
- Groups (M2) reuse the same steps; the buddy asks them and the Board votes
  on the options.
