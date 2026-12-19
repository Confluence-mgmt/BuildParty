# M5 end to end (dry)

## What it does

One dry run ($0, fake models, no secrets) that proves the M5 pieces work
together: a Roblox group, a Godot group that ships for desktop and Steam,
and the pre-launch pieces in one live session. It is the M5 acceptance
test (T-46) and runs in `ci` on every heavy change.

| Part | Where | What it checks |
|---|---|---|
| Roblox group | `server/engines/roblox/m5-group.test.ts`, `roblox` CI job (`make roblox-test`) | A game from the obby kit (plan engine `roblox`); Ana's lane task (a new finish pad) and Ben's (a hazard on it) each run through the studio harness with T-37's Roblox gates (build = Selene, StyLua, luau-lsp, Lune specs, Rojo build; playtest skipped; code-evidence reviewer; merge) and merge; a jump out of reach stops at the build gate, is not merged, and the adapter's own check names the Lune specs; the `.rbxl` download opens in Lune's `roblox` library with both changes and without the refused one |
| Godot group | `app/web/tests/m5-e2e/m5.e2e.spec.ts`, `m5-e2e` CI job (`make m5-e2e`) | The host saves her stuff (passkey) and publishes the platformer game; the game page shows "Desktop download"; logged out, the Windows, Linux and macOS zips build with real Godot and download; the published project's export zip goes through the desktop exporter to a dry SteamPipe layout (Preview, placeholder ids, the game's own name) and `upload.sh` says SKIP |
| Onboarding | same | Landing to lobby in exactly 2 taps on a phone (counted across page loads, name left prefilled); a friend joins from the invite link |
| Metrics | same | `/metrics` is 401 without `METRICS_TOKEN`; with it, 2 parties, 3 members, the desktop route's requests, uptime |
| Error reports | same | SIGUSR2 to the server throws outside any request; a mock Sentry endpoint (`SENTRY_DSN`) gets the envelope with the token and email redacted |
| Legal | same | The six legal pages with the DRAFT note, `/legal/licenses` lists Godot |
| Rate limits | same | One address flooding `POST /parties/:id/ticket` (auth class) gets 429 with `Retry-After`; a 4 MB `Content-Length` gets 413; a chunked write gets 411; the party's own friends are untouched |
| Backup drill | same | `backup run` mid-session, server stopped, data dir deleted, `backup restore --at <that id>`, server started: both browsers reload into the same party, 2 seats filled, Ben's buddy answers him, the published game is back |
| Preflight | same | `ops preflight` (T-44) passes, or skips only key-gated items. Until T-44 is on main the step is recorded as **pending** in `results.json` and as a test annotation, never as a pass; once T-44 lands it runs `deploy/ops preflight --base <server> --json`: no FAIL, and every SKIP names a missing key or Mike-only setting |

Artifacts (CI artifact `m5-e2e`): a video per browser, screenshots,
`results.json` (every step: passed, pending or failed; also in the job
summary), `metrics.txt`, `sentry-envelope.txt`, `app_build.vdf`,
`server.log`. Screenshots of a run: [lobby on a phone](../screenshots/T-46/02-lobby-ana-phone.png),
[game page with desktop downloads](../screenshots/T-46/04-game-page-desktop-downloads-anadesk-desktop.png),
[the party after the restore](../screenshots/T-46/06-after-restore-ben-desktop.png).

## How it works

- The party server is `startApp()` from `server/app/src/boot.ts`, the same
  wiring as `npm start` and the Docker image's entrypoint, through
  `server/app/tests/m5-e2e/server.ts` (adds only the SIGUSR2 hook). Its data
  lives in one folder with the default layout, like the image's `/data`
  volume, so a backup covers all of it. Decision
  [0046](../decisions/0046-m5-e2e.md) says why it is not `docker compose up`.
- `server/app/tests/m5-e2e/seed.ts` makes the Godot group's party before
  the first boot (a platformer store game, version `bp-v1`, a stand-in party
  build), as T-29's gallery seed does: the M3/M4 e2es already drive ideate,
  realize and build in the browser; this one starts at publish.
- Browsers send each person's address in `X-Forwarded-For` with
  `TRUSTED_PROXY=loopback` (as behind Fly's proxy), so the T-41 guard
  limits them like real clients.
- The spec talks to the backup CLI, the desktop exporter and the Steam tools
  through their real entry points (`server/backup/bin/backup.mjs`,
  `godot/export-desktop/cli.ts`, `tools/steam/steampipe.mjs`, `upload.sh`).

## How to test it

```sh
make m5-e2e        # Godot group + pre-launch (installs Godot 4.6.3 and its desktop templates)
make roblox-test   # includes the Roblox group (installs the pinned Roblox tools)
KEEP=1 make m5-e2e # keep the run's data dir (printed in server.log) for a look
```

About 2.5 minutes for `m5-e2e` on a 4-core machine (most of it the three
desktop exports); the Roblox group about 20 s.

## Limits

- **Pending until their tasks land** (each turns into a real check then):
  picking Roblox in realize and the gallery's engine label and remix
  keeping the engine (T-38); `ops preflight` (T-44). The Roblox
  group's lane changes are scripted, like the M3/M4 e2es' lane agent.
- The Roblox checks allow an unisolated fallback, as T-35's and T-37's
  runtime tests do (CI runners have no unprivileged namespaces); where the
  jail exists they run in it (T-37 binds `tools/roblox` read-only).
- The injected error is a process-level crash; route errors are covered by
  `make obs-test`.
- The desktop builds are checked as zips (signature, size, the Linux
  executable inside); running an exported build is the `desktop-export` job.

## Borrowed from

- Playwright's virtual WebAuthn authenticator and per-context video, as in
  the T-33 remix e2e (Apache-2.0, Microsoft).
- The restore drill shape (back up, destroy, restore, verify the service)
  from T-40's drill and the common "test your restores" practice (Google
  SRE book, "Data Integrity", ch. 26).
- Lune's `roblox` library (MPL-2.0, tool only) to open the `.rbxl` the way
  Studio would.
