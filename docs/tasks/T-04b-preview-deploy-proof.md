# T-04b: Prove the Cloudflare preview deploy

- Wave: 3 · Depends on: T-04 · Milestone: M1
- Status: done, folded into T-04: its progress notes are in
  [docs/progress/T-04.md](../progress/T-04.md) (T-49c pairing rule)
- Allowed protected paths: (none)

## Goal

T-04 built the Cloudflare Pages deploy (`.github/workflows/preview.yml`) but
it skips until the secrets exist. Once they do, prove it works end to end and
record the production link.

## Needs Mike

Repo secrets `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` (custom token,
Account, Cloudflare Pages, Edit). See `docs/decisions/0005-preview-hosting.md`.
The worker asks the orchestrator, never Mike directly.

## Files

- `docs/PROGRESS.md`: real production URL under "Play links"; T-04 and T-04b
  to Done.
- `.github/workflows/preview.yml` and `scripts/preview/` only if the first
  real deploy shows a bug (then add `.github/workflows/` to the allowed paths
  line above in the same PR).

## Acceptance checks

- The `deploy` job runs green on this task's PR: it publishes the site,
  prints the URL, every file returns 200 and the live browser check passes.
- The PR gets one `buildparty-preview` comment with a working
  `pr-<number>` link that opens `games/smoke` on a phone.
- After merge, the `deploy` run on main prints the production URL; a
  follow-up line in PROGRESS.md (next PR) or this PR records it.

## Out of scope

Custom domains, Cloudflare Access, game servers.
