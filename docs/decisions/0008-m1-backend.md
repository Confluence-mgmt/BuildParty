# 0008: M1 backend is a GitHub Actions workflow

- Status: accepted
- Date: 2026-12-17
- Decided by: T-08 worker (brief allowed it), to revisit in the M2 plan

## Context

M1 ends when Mike types one sentence and plays the game on his phone. The
pipeline (question flow, kit copy, harness with gates, Web export, deploy)
needs the Anthropic key, the Cloudflare token, Godot, Xvfb and up to an hour of
compute. We have no app server, and M1 must not wait for one.

## Decision

The backend for M1 is `.github/workflows/studio.yml` (`workflow_dispatch`).

| Option | Why not / why |
|---|---|
| Static page calls the Anthropic API from the browser | Would ship the key to every visitor |
| A small server (Fly, Workers, Edgegap) now | Hosting choice is an M2 decision; one more thing to secure and pay for |
| `workflow_dispatch` on GitHub Actions | Secrets stay in the repo, Godot and Xvfb already work there, the GitHub app runs it from a phone, the run page is the progress view, and every game becomes a reviewable PR |

- Inputs: `idea` (one sentence), optional `slug`, `budget` ($4, $8 default,
  $12 for the harness tasks; the question flow adds under $1), `dry_run`
  (no models, $0, no PR).
- The question flow runs in auto mode: the idea answers the pitch and every
  other question takes its recommended default. M2 brings the real chat.
- Each run deploys its game to the Pages branch `studio-<slug>`, so the play
  link works before the PR merges. The link is the first annotation of the
  run and the last line of its summary.
- The game is its own PR (`studio/<slug>`). A PR opened with the Actions token
  starts no workflows, so the run dispatches `ci` on the branch and turns on
  auto-merge; it merges when `ci` is green. Every change in it already passed
  the gates. This needs "Allow GitHub Actions to create and approve pull
  requests" (Settings, Actions, General); without it the run prints a compare
  link instead.
- **Exception to CLAUDE.md rule 5 for studio game PRs.** Rule 5 asks for an
  independent reviewer session before a merge. A studio PR holds only one new
  game folder, and every change in it already passed the in-pipeline
  code-blind Reviewer gate (T-07) plus the build check and playtest; the PR
  then needs `ci`. Mike's standing merge rule is "auto-merge when checks
  pass" and the T-08 brief asks for auto-merge on green gates, so the
  Reviewer gate stands in for the reviewer session here. Changes to the
  platform itself (anything outside a new `games/<slug>/`) still need rule 5.
- Merges made with the Actions token do not start `preview.yml` on main, so
  `nightly.yml` redeploys production every night (and checks every game in a
  headless browser, filing an issue when one breaks).
- The studio page (`app/web/`, served at `/studio/` on the preview site) has
  one box for the sentence; "Build it" copies it and opens the workflow form.
  GitHub cannot prefill dispatch inputs from a link, and the page must not
  hold a token, so it cannot start the run itself.

## Limits

- Runs are capped at 80 minutes. A second run with the same idea gets the
  next free name (`<slug>-2`); each run pushes its own branch.
- Spend per run is capped by `budget`; the summary reports what was spent.
- A real app server (live chat flow, progress streaming, the party) is M2.
