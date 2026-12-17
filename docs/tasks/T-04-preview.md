# T-04: Hosted web preview per merge

- Wave: 3 · Depends on: T-02 · Milestone: M1
- Allowed protected paths: .github/workflows/

## Goal

Every merge to main publishes the web build of the sample game to a stable
link Mike can open on his phone; PRs get their own preview link.

## Files

- `.github/workflows/preview.yml`: deploy job on push to main and on PRs.
- `docs/decisions/0003-preview-hosting.md`: host choice (guess: GitHub Pages
  is not available for private repos on free plans, so likely Cloudflare
  Pages or Netlify free tier; needs Mike to create an account or token).

## Acceptance checks

- The deploy job publishes `games/hello` web export and prints the URL.
- The URL loads and the Godot canvas starts (headless browser check in CI,
  with a screenshot).
- Godot web export headers (COOP/COEP for threads) are set or a
  single-threaded export is used; the decision is recorded.
- PRs get a preview URL posted on the PR.
- Without the Cloudflare secrets the deploy job skips with a notice and the
  `ci` check stays green.

Scope change (review of PR #4): the deploy needs Mike's Cloudflare secrets,
which did not exist yet. The two checks that need a real deploy ("publishes
and prints the URL", "preview URL posted on the PR") moved to
[T-04b](T-04b-preview-deploy-proof.md). T-04 delivers the workflow, the
site build, the local headless browser check and the clean skip.

## Out of scope

Edgegap game servers, multiplayer, custom domains.

## Needs Mike

A hosting account or deploy token, stored as a GitHub Actions secret. The
worker asks the orchestrator, never Mike directly, and never commits it.
