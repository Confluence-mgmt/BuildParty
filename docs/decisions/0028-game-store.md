# 0028: game store, builds and export (T-28)

Status: accepted. Follows decision 0027 ("one git repo per game").

## Layout

- `<gamesDir>/<gameId>.git`: a bare repo per game. `main` is the live line;
  versions are annotated tags (`bp-v<n>` from playtests, any name from
  `GameStore.tag`). `GameStore.tag` never moves a tag; T-16 re-tags
  `bp-v<n>` after a rollback, so version checkouts are keyed by commit and
  an old one is never deleted under a running world.
- `<gamesDir>/<gameId>/`: the game's workspace, a `git worktree` of that
  repo on `main`. It is the same folder the party server already used
  (`<gamesDir>/<slug>`), so the Director, realize, the harness, the merge
  queue, live reload and T-16's playtest loop keep working on a folder and
  every commit or tag they make lands in the store directly.
- `<gamesDir>/.versions/<id>/<tag>/`: read-only checkouts for worlds that
  run a version. `<gamesDir>/.trash/`: soft-deleted games (the id is free
  again; an admin can bring one back by moving it).
- `buildparty.json` inside each bare repo: kit, credits, parties that worked
  on it, `fromTag`, origin.

Why worktrees and not clones: T-16 already freezes versions with `git tag`
inside the game folder; with a worktree those tags are the store's tags with
no push step to forget.

## Safety

- Git runs through `spawnSync` with an argument array, no shell; system and
  user config, hooks and credential helpers are off; inherited `GIT_*`
  variables are dropped. Game ids, versions and paths are checked against
  strict patterns before they reach git, and option parsing ends first.
- Harness worker copies never get the workspace's `.git` link, and a `.git`
  at any depth (any case) is never copied or merged, so a worker cannot touch
  history or plant a nested repo. Before every commit the store also removes
  nested `.git` folders, and git runs with fsmonitor, submodule recursion,
  pagers and external diffs off: no config in a game's tree can run a command.
- Adopting an old T-16 repo clones it bare and commits pending work under the
  store's config; the old repo's own config is never used.

## Builds and assets

`ObjectStore`: local disk under `data/objects` by default; R2 (any S3
endpoint, SigV4 signed over fetch, no SDK) when `R2_ACCESS_KEY_ID`,
`R2_SECRET_ACCESS_KEY`, `R2_BUCKET` and `R2_ACCOUNT_ID` (or `R2_ENDPOINT`)
are set. Builds go to `games/<id>/builds/<version>/` with a `.complete`
marker written last.

## Export

`git archive` of the tag (never the work tree) with an allow-list: every
committed file is checked (lower-cased) and named as a literal pathspec.
Left out at any depth: `.buildparty/`, `.godot/`, `.git`, `.env*`, keys,
certificates, keystores, `export_credentials.cfg`, `.npmrc`, `.netrc`, and
`addons/buildparty_ci`. Exports run off the event loop, at most 2 at once. The recipe (GameSoul, style bible, plan, assets.json,
style frames, demos, plan history, prompts) goes to `recipe/` with a
`.gdignore`. A generated `README.md` (or `BUILDPARTY.md` when the game has its
own README) names the kit and its attribution, credits, license files and
every asset with provider and license. Who may export: members and the host
of a party that worked on the game; T-29 adds friends and public. A
request without a party token gets 403 whether or not the game exists. A
party is never linked to a game another party made, and the Director skips
slugs whose `<slug>.git` exists.

## Migration

- Studio games (T-08) were never merged to main: they live on `studio/*`
  branches. `gamestore migrate` replays each `games/<slug>` history as
  standalone commits (same result as `git subtree split`, no git-subtree
  needed), authors and dates kept; the same slug from another run gets
  `-r<run id>`. Re-runs skip what is there. Nothing to remove from main;
  deleting the studio branches is Mike's call.
- Party games written as folders (or T-16 repos) are adopted in place at
  party server boot, history and tags kept.

## Guesses

6 exports a minute per party. Kits copied without `.buildparty/` and `.godot/`.
