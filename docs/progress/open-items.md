## M4: what needs Mike

Optional; accounts work without any of these.

1. **Optional from Mike: Discord app credentials to enable Discord login.**
   Make an app at <https://discord.com/developers/applications>, OAuth2,
   add the redirect `<PUBLIC_URL>/auth/oauth/discord/callback`, then set
   `DISCORD_CLIENT_ID` and `DISCORD_CLIENT_SECRET` on the party server
   (Fly secrets or the compose env). Until then the Discord button is hidden.
2. Your admin account (for T-31 moderation): sign up with a passkey, read
   your id on the account page (`/account`), and set
   `ADMIN_ACCOUNT_IDS=<id>` on the party server.
3. Guesses to confirm: sessions last 30 days; "last played" in My games is
   the newest of the party's world times (T-24) and its last Board activity;
   300 passkey ceremonies per client address per minute.
4. Follow-ups (not T-27): passkeys accept sign-in without user verification
   (`requireUserVerification: false`, for security keys without a PIN); a
   host who continues on a new device gets a member token but not a new host
   token (host-only HTTP routes such as new invites still need the first
   browser). The `trust proxy` follow-up is done for the passkey rate limit
   by T-27b (`TRUSTED_PROXY`); the party server's `POST /parties` limiter
   (`server/app/src/server.ts`) still keys on `req.ip` (one bucket behind
   Fly) and should switch to `clientAddress(req, trustedProxy)` (T-32).

## M2: what needs Mike

M2 works end to end without any of these; each is optional or a test run.

1. **Run the live suites once** (Actions, harness-live, pick a suite; each
   skips without the key): `party` (three friends, every agent real, under
   $5), `director` (under $2), `buddy` (under $1), `producer` (under $1).
   None has run yet, so live prompts are untested.
2. **Play it with friends:** `docker compose up` (or `make app`), open
   `http://localhost:2567`, share the invite link. Builds are dry (see 5).
3. `FLY_API_TOKEN` (optional): hosted party server on Fly (`docs/deploy.md`).
4. `OPENAI_API_KEY` or `FAL_KEY` (optional): real style frame pictures
   instead of placeholders (about $0.10 a party).
5. Decide when parties get real builds: today the play link is a dry build
   page (fake harness on a stand-in kit). The real build (kit, gates, Web
   export, hosted link per party) is M3 work (T-22 server manager).
6. Repo setting "Allow GitHub Actions to create and approve pull requests"
   (from T-08b; studio game PRs).
7. Guesses to confirm or change: buddy share 25% of the party budget (floor
   $0.25 each), Director and Producer 10% each (floor $1), assets 5%;
   waits 5 min pitches, 3 min votes, 5 min review, 60 s per realize
   question; T-16: 3 min for playtest answers, the next sprint's Opus share
   5% (floor $0.50), $0.10 per party for the "OK to share?" reader; a sent
   back sprint is re-posted unchanged (the group talks it over).
8. T-16 follow-ups: frozen playtest versions are served by the party server
   (`/play/<slug>--v<n>/`), not Cloudflare Pages (the server has no Pages
   credentials; T-22 hosting can add it behind `PreviewDeployer`); builds
   are still dry, so a frozen version is the dry play page; a rollback
   restores the game's files but leaves the Board's done tasks as they are;
   the T-12 regex reads "yes 👎" as a clear yes (strips emoji); after a
   rollback drops a pending sprint, `RealizeSession.plan` and `plan.json`
   still hold that sprint's revision (harmless: the next sprint bumps it);
   the rollback refusals while a plan is approved or building have no
   direct test yet.
9. T-15b done (see the Done table). Follow-up: Opus's brief polish in
   `server/flow` (T-06) could still write a parked add-on into the pitch; a
   guard there needs a flow task.

**M3 live world: done** (T-26, see "M3: done" below).

## Next (M0 and M1)

| Wave | Task | Runs | Depends on |
|---|---|---|---|
| 2 | [T-02 Godot headless CI](../tasks/T-02-godot-ci.md) | done | T-01 |
| 2 | [T-03 Vendor Summer skills, templates and Genex Godot plugin](../tasks/T-03-vendor.md) | done | T-01 |
| 3 | [T-04 Hosted web preview per merge](../tasks/T-04-preview.md) | done (with [T-04b](../tasks/T-04b-preview-deploy-proof.md)) | T-02 |
| 3 | [T-05 Agent harness](../tasks/T-05-harness.md) | done (live test: workflow active, first run after T-05b merges) | T-02, T-03 |
| 3 | [T-05b CI follow-ups](../tasks/T-05b-ci-followups.md) | done | T-02, T-05 |
| 4 | [T-06 Solo question flow writing GameSoul.md](../tasks/T-06-question-flow.md) | done (live model test waits on API key) | T-03, T-05 |
| 4 | [T-07 Reviewer and playtester gates](../tasks/T-07-gates.md) | done (live reviewer check waits on the API key) | T-02, T-05 |
| 5 | [T-08 End to end: idea to hosted playable game](../tasks/T-08-e2e.md) | alone | T-04, T-06, T-07 |
| 5 | [T-08b Live studio runs and the M1 sign-off](../tasks/T-08b-live-runs.md) | after T-08 | T-08 |

M1 is done when Mike opens a hosted link on his phone and plays a game made
from one sentence.

## Play links

- Production (main): **<https://buildparty.pages.dev/>** (smoke game:
  <https://buildparty.pages.dev/smoke/>). Redeployed on every merge to main.
- PR previews: `https://pr-<number>.buildparty.pages.dev/`, posted as a
  comment on each PR (first proven on the T-04b PR,
  <https://pr-6.buildparty.pages.dev/smoke/>).

## Notes for every worker

- Required status check is named `ci` (the last job in
  `.github/workflows/ci.yml`). Add new jobs to its `needs:` list.

- The guard hook (`.claude/hooks/guard.py`) blocks pushes to main, force
  pushes, deleting tests, secrets files, and edits to `vendor/` and
  `.github/` unless your task file has an "Allowed protected paths" line.
  It finds your task from `$BP_TASK`, a `T-xx` in the branch name, or
  `.claude/current-task`.

- Branch protection on main: see "Repo settings" below.

- The screenshot job posts or updates one PR comment per game with a link to
  the PNG artifact, and prints the PNG as base64 in its log (decode it to
  look without artifact access). Inline images need hosting (T-04).

- Keep `games/smoke/`: with no game folders the CI matrix is empty and the
  Godot jobs error, which turns `ci` red.

- Game folders other than the top-level `games/README.md` are skipped by
  markdownlint and yamllint: kit text and generated briefs are not repo docs.

## Repo settings

**Set by Mike (2026-12-17).** The Claude GitHub proxy refuses repository
settings writes, so Mike set these by hand:

1. Settings, General, Pull Requests: **Allow auto-merge** and
   **Automatically delete head branches** are on.
2. Ruleset "Protect main" (no bypass): pull request required with 0
   approvals (reviewer sessions run as the same GitHub account, and GitHub
   does not let an author approve their own PR), status check `ci` required,
   force pushes blocked, deletions restricted.
3. Repo secrets exist: `ANTHROPIC_API_KEY` (prepaid credits, no monthly cap:
   keep live runs rare), `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`.

A worker still never merges by hand: it enables auto-merge (squash) on a PR
once the reviewer session approves, and GitHub merges when `ci` is green.
