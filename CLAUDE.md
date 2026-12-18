# BuildParty: rules for every Claude session

BuildParty lets 2 to 6 friends ideate, realize and implement a game together,
each with their own AI buddy, then play it on hosted servers. The full spec is
`docs/spec.md`; it is the source of truth. This file is the short version.

## Hard rules

1. **One repo only.** `Confluence-mgmt/BuildParty` is the only repository you
   may read, clone, write or reference. Every other repo this GitHub account
   can reach belongs to another company: never touch it. Never create repos.
2. **Start every task by reading** `docs/PROGRESS.md` and your
   `docs/tasks/T-xx.md`. Do only what the task file says; anything else goes
   in "Out of scope" or a new task proposal in the PR.
3. **Tests first.** Every acceptance check in the task file becomes a test
   (or a CI step) that you write before the code. A task is done when those
   tests pass in CI, not when it works on your machine.
4. **One task = one branch = one PR.** Keep it small (half a day of work at
   most). Name the branch after the task, e.g. `task/T-02-godot-ci`, and put
   the task id in the PR title.
5. **Never push to `main`** and never force-push. `main` changes only by
   merging a PR whose `ci` check is green and that an independent reviewer
   session has approved. Merges are automatic once both are true.
6. **Never** delete, skip or weaken a test; never edit `vendor/` or
   `.github/` unless your task file lists them under "Allowed protected
   paths"; never commit secrets, keys, tokens or `.env` files.
7. **Visual proof.** Every game-facing PR attaches a screenshot or short clip
   from the headless run.
8. **Update `docs/PROGRESS.md` in every PR** by writing `docs/progress/T-xx.md`
   and running `make docs-fix` (PROGRESS.md is generated; never hand-edit it).
9. **Stuck rule.** After 3 failed attempts at the same check, stop, push what
   you have, and report in the PR: what failed, what you tried, your best
   guess. The orchestrator re-plans the task smaller.
10. **Write down decisions.** A choice that a later task depends on gets a
    one-page file in `docs/decisions/` (see `0001-stack.md`).

## Stack (decided, see docs/decisions/0001-stack.md)

- **Engine:** Godot 4.x, GDScript. Roblox, Three.js and Unity adapters later.
- **Real-time:** Colyseus (TypeScript, Node) for the party room only.
  Games use Godot's built-in WebSocket multiplayer behind `Net`
  (`docs/architecture.md`, decision 0018). Hosting on Edgegap later.
- **Party service:** TypeScript backend (Board, votes, lanes, call-outs).
- **Models:** Claude only. Opus for Director and Reviewer, Sonnet for
  workers, Haiku for buddy small talk and routing. No custom models.
- **Agent harness:** borrowed from Genex Loop (MIT): lead plus workers, each
  in its own copy, a judge, health checks, ProcessSandbox. Claude Code
  subagents inside workers.
- **Borrow first** from MIT/Apache sources (Summer Engine skills and
  templates, Genex, OpenGame Debug Skill, Godot MCP). Borrowed code lives in
  `vendor/` unchanged, with its license recorded in `vendor/LICENSES.md`.

## Architecture in one breath

Friends' clients (Godot web export plus a thin web shell) talk to their own
buddy agent. Buddies post to the party service (Board). The Director and
Producer hand tasks to the studio harness, whose workers edit sandboxed
copies. Changes pass gates (build check, headless playtest, Reviewer judge,
merge queue) before hot-reloading into the live world server (headless Godot
plus a Colyseus room). Games are git repos with a `.buildparty/` folder.

## Standing rules (Mike, Dec 17; decision 0049)

- **Document everything in the repo**; memory and chat are not docs. Each
  task updates `docs/features/<area>.md`, `docs/decisions/` for a choice and
  `docs/progress/T-xx.md`, and links new docs from `docs/README.md` or its
  folder's README (`tests/test_docs.py`). No docs = changes requested.
- **No shared append points** (T-49b): index lines go in sorted position;
  `make docs-fix` before pushing and after merging main (CI job `docs`).
- **Mike is always away.** Park Mike-only items in `docs/launch.md` "Needs Mike"; carry on.
- **Live spend:** log each paid run in `docs/spend-log.md`; stop at $180 of
  the $200 line and tell the coordinator. `ci` stays dry.
- **Borrow first** (MIT/Apache, competitors); cite it in the feature page.

## Repo map

- `docs/README.md` index of every doc · `docs/spec.md` spec ·
  `docs/PROGRESS.md` status · `docs/tasks/` one file
  per task · `docs/decisions/` why we chose things
- `.claude/agents/` reviewer, playtester, debugger · `.claude/skills/`
  borrowed skills (T3) · `.claude/settings.json` + `.claude/hooks/` guards
- `app/` web shell · `server/` party service and Colyseus rooms · `games/`
  genre kits and sample games · `tests/` tests · `vendor/` borrowed code

## Checks

Run `make check` before you push; CI runs the same plus the `ci` gate.
For a Godot game, `scripts/ci/check.sh games/<name>` runs the CI Godot jobs
locally (import, GUT tests, Web export, screenshot) into `build/ci/<name>/`.
Pinned Godot and GUT versions: `docs/decisions/0002-godot-version.md`.
