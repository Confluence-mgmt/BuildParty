# Progress

Every PR updates this file. Workers: read this first, then your task file in
`docs/tasks/`.

## Done

| Task | What | PR |
|---|---|---|
| T-01 | Repo scaffold: CLAUDE.md, spec, tasks, hooks, CI `ci` gate, test skeleton | T1 scaffold PR |
| T-02 | Godot 4.6.3 headless CI: import, GUT tests, Web export, screenshot per game; `games/smoke` canary; `scripts/ci/` | T-02 PR |
| T-04 | Cloudflare Pages preview per PR and production on main (`preview.yml`, `scripts/preview/`), browser check, decision 0003 | T-04 PR |

## In progress

None.

## Next (M0 and M1)

| Wave | Task | Runs | Depends on |
|---|---|---|---|
| 2 | [T-02 Godot headless CI](tasks/T-02-godot-ci.md) | done | T-01 |
| 2 | [T-03 Vendor Summer skills, templates and Genex Godot plugin](tasks/T-03-vendor.md) | in parallel with T-02 | T-01 |
| 3 | [T-04 Hosted web preview per merge](tasks/T-04-preview.md) | done | T-02 |
| 3 | [T-05 Agent harness](tasks/T-05-harness.md) | in parallel with T-04 | T-02, T-03 |
| 4 | [T-06 Solo question flow writing GameSoul.md](tasks/T-06-question-flow.md) | in parallel with T-07 | T-03, T-05 |
| 4 | [T-07 Reviewer and playtester gates](tasks/T-07-gates.md) | in parallel with T-06 | T-02, T-05 |
| 5 | [T-08 End to end: idea to hosted playable game](tasks/T-08-e2e.md) | alone | T-04, T-06, T-07 |

M1 is done when Mike opens a hosted link on his phone and plays a game made
from one sentence.

## Play links

Production (main): **pending the Cloudflare secrets.** Once
`CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` are set, the next merge to
main deploys and prints the link in the `preview` run's summary, most likely
`https://buildparty.pages.dev/` (game: `/smoke/`). The next PR that touches
PROGRESS.md replaces this line with the real URL. PR previews are posted on
each PR as `https://pr-<number>.<project>.pages.dev/`.

## Notes for the next worker

- Required status check is named `ci` (the last job in
  `.github/workflows/ci.yml`). Add new jobs to its `needs:` list.
- The guard hook (`.claude/hooks/guard.py`) blocks pushes to main, force
  pushes, deleting tests, secrets files, and edits to `vendor/` and
  `.github/` unless your task file has an "Allowed protected paths" line.
  It finds your task from `$BP_TASK`, a `T-xx` in the branch name, or
  `.claude/current-task`.
- Branch protection on main: see "Repo settings" below.
- Godot (T-02): pinned to 4.6.3 with GUT 9.6.1
  (`docs/decisions/0002-godot-version.md`). Any `games/<name>/` with a
  `project.godot` is picked up by CI automatically: it must use the GL
  Compatibility renderer and have a "Web" export preset with
  `variant/thread_support=false` (copy `games/smoke/export_presets.cfg`).
  GUT tests go in `games/<name>/tests/test_*.gd`. Run
  `scripts/ci/check.sh games/<name>` locally; outputs land in
  `build/ci/<name>/` (web build, junit.xml, screenshot.png, logs).
- The screenshot job posts or updates one PR comment per game with a link to
  the PNG artifact, and prints the PNG as base64 in its log (decode it to
  look without artifact access). Inline images need hosting (T-04).
- Keep `games/smoke/`: with no game folders the CI matrix is empty and the
  Godot jobs error, which turns `ci` red.
- Previews (T-04): `.github/workflows/preview.yml` is separate from `ci.yml`
  and is not part of the `ci` gate. Every run builds the site and opens each
  game in headless Chromium from a local server (`site` job, screenshots as
  base64 in its log); with the Cloudflare secrets it also deploys and checks
  the live URL. New games under `games/` are picked up automatically. The
  workflow cannot push to main, so the production link above is written by
  hand. Single-threaded exports only; COOP/COEP switch in decision 0003.
- Follow-ups from T-02 review: T-03 should add a GUT 9.6.1 (MIT) row to
  `vendor/LICENSES.md` (GUT is fetched into `games/*/addons/gut/`, not
  committed); a later task should pin SHA-256 checksums for the Godot and GUT
  downloads (the install scripts already log them).

## Repo settings

**Not set yet (needs Mike).** The Claude GitHub proxy refuses repository
settings writes, so T-01 could not set these. Mike sets them once in GitHub:

1. Settings, General, Pull Requests: tick **Allow auto-merge** and
   **Automatically delete head branches**.
2. Settings, Branches (or Rules, Rulesets), add a rule for `main`:
   require a pull request before merging (0 approvals, because reviewer
   sessions run as the same GitHub account and GitHub does not let an author
   approve their own PR), require status check `ci`, block force pushes,
   block deletions.

Until then the guard hook and CLAUDE.md rule 5 are the only protection, and
the orchestrator merges green, reviewer-approved PRs itself.
