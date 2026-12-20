# Live world

## What it does

Each party plays its game in a live shared world: one headless Godot game
server per party, which friends join from the web client ("Join world") on
phone or desktop, while the game keeps changing under them.

## On the Stage: HUD, toasts, call-out sheet (UI-5)

- **Play here** (and the play stage's big **Play**) puts the world on the
  Stage: full-bleed on phones, the rail hidden and the phase bar collapsed to
  **Back to party** on desktop. The frame carries T-26d's sandbox
  (`allow-scripts allow-pointer-lock`, decision 0065).
- **HUD** (`components/play/PlayView.tsx`): friends' avatars in their seat
  colours (away ones dimmed) and who is building now (buddies on a `doing`
  task, by lane owner).
- **World toast** (`WorldToast` on UI-1's `Toast`): "Ana's buddy: jumps higher
  · v2+1 · live in 2.4 s." in the requester's colour, gone after 4 s; a failed
  update stays until dismissed. The host gets **Undo**, which opens the rewind
  confirmation for the latest save point ([playtest.md](playtest.md)).
- **Call-out sheet** (`CalloutSheet` on UI-1's `Sheet`): a bottom sheet with
  the screenshot and marker, big chips and "Say it your way"; T-21's capture
  and routing are unchanged.

UI-9: leaving the world ("Back to party") clears its toast, so it can't sit
over the Stage's sheets; while the world is full-bleed the site footer with
the cookie notice is hidden (`shell.css`, `body:has(.shell-play)`).

## How it works

- Netcode: Godot's built-in WebSocket multiplayer behind the `Net` autoload
  (`games/_shared/net/`): `start_server`, `join`, `start_offline`, spawn and
  sync helpers, server authority. Colyseus is not used for games (see
  [architecture](../architecture.md)).
- Game servers: `server/gamehost/src/` (`GameHost` with a `local` adapter:
  port pool 9100-9199, memory and CPU caps, crash restarts; an `edgegap`
  adapter, off without `EDGEGAP_TOKEN`), `manager.ts` (idle stop after
  10 min), `proxy.ts` (`/play/:partyId` WebSocket proxy on the app's origin,
  signed member tickets), `godot-env.ts` (environment allowlist: game code
  never sees the app's secrets).
- Joining (T-24e): world tickets last 2 minutes. `Net.join` fetches a fresh
  one before every try (web: from the party page that opened the game,
  `app/web/party/src/lib/worldTickets.ts`; native: `--ticket-from`), waits
  15 s for auth, and retries once on a new ticket before showing an error.
  The `/play` proxy logs every close with a reason (`[gamehost] /play close
  ... reason="auth timeout"`): read it first when a friend cannot get in.
- Worlds bind `127.0.0.1`; the per-party web build is served at
  `/party-worlds/<party>/<key>/...` (`server/app/src/live.ts`). It serves the
  base the world runs, the one before it, and (T-96) the base a restart in
  progress moves to (`LiveReload.restartingTo`): the restarted server tells
  its clients the new base before LiveReload commits it, and web pages reload
  onto it at once. Before T-96 that page was a 404 that never retries, and
  every friend left the world (strict run 9). A rolled-back base stays a 404.
- T-26d, builds are hostile input:
  - Every web export (party builds and live-world builds) goes through
    `exportWeb()` in `server/engines/godot/webexport.ts` (the Godot adapter's `export("web")`): a copy without `.git`,
    `build/` and `.godot/` (the running world's caches never reach the
    editor, nor a symlink planted in them), the editor-code check (which refuses any other symlink), then the **server's own Web preset**
    (`server/engines/godot/presets/web.ts`) in place of the party's
    `export_presets.cfg`. A party preset that sets a custom template, HTML
    shell, head include or PWA file is refused (custom templates zip-slip files
    anywhere the server can write; shells publish server files). Only the
    party's include/exclude globs carry over; `.buildparty/*` never ships.
  - Every `/party-worlds/*`, `/play/*` and `/worlds/*` response carries
    `BUILD_HEADERS` (`server/gallery/src/build-headers.ts`): CSP `sandbox
    allow-scripts allow-pointer-lock allow-popups` (no `allow-same-origin`), so
    a build is an opaque origin even opened top-level: no app localStorage, no
    cookies, cannot navigate the party tab. CORS `*` without credentials for its
    own .wasm/.pck/patch fetches. The app sends no credentialed CORS at all
    (Colyseus's default reflected the origin with credentials).
  - "Join world" opens the build top-level with `openWorld()`
    (`app/web/party/src/lib/world.ts`); its settings (server URL with the world
    ticket, game token, name, base) are in the URL **fragment**, never the query
    or storage. Call-outs reach the party tab by `postMessage` to the opener;
    origin-`null` messages count only from a window the tab opened or one of its
    own frames (`app/web/party/src/lib/callout.ts`). T-24e's fresh-ticket
    requests (`bp_net` Net, `app/web/party/src/lib/worldTickets.ts`) take the
    same road: the world asks its opener (or parent), the party tab answers
    only a window it opened or its own frame, with targetOrigin `*` (an opaque
    origin cannot be named). "Play here" frames are
    `sandbox="allow-scripts allow-pointer-lock"`.
  - `bp_session` is `SameSite=Strict`; the `/play` WebSocket takes a ticket only.
- Decisions: [0018](../decisions/0018-m3-live-world.md),
  [0022](../decisions/0022-game-hosting.md),
  [0024d](../decisions/0024d-world-ticket-identity.md),
  [0024e](../decisions/0024e-join-reliability.md),
  [0026](../decisions/0026-live-world-e2e.md),
  [0026b](../decisions/0026b-game-secrets.md),
  [0026d](../decisions/0026d-build-origin.md).

## How to test it

- `make mp-test`, `make gamehost-test` (real Godot), `make live-world-test`,
  `make world-e2e` (CI job: three browsers build live end to end).
  `deploy/worlds-check.sh` in the CI `image` job.
- Screens from the sandboxed world e2e run: `docs/screenshots/T-26d/`.
- T-26d: `server/app/tests/godot/export-presets.test.ts` (real Godot: the
  zip-slip and HTML-shell fixtures reproduce the attack with the party's preset
  and show it gone with the server's; filters; no `.godot/`),
  `server/app/tests/t26d-build-origin.test.ts` (preset rules, export spy,
  headers on every build route, CORS without credentials),
  `app/web/tests/remix-e2e/build-sandbox.spec.ts` (Chromium: a build page
  cannot read the app's storage, send its cookies, read the API with
  credentials or navigate its opener; runs in `make remix-e2e`), and
  `make world-e2e` (assets through CORS, settings in the fragment, call-outs
  via the opener).
- T-15f: the world e2e's call-out step clicks only a critter well inside the
  game window (`critterTarget` in `app/web/tests/world-e2e/probe-check.ts`,
  unit test `app/web/tests/unit/callout-target.test.ts`), reads and clicks
  it in one step inside the page (the probe publishes it every frame), and
  waits on the
  picker's own state (mode on, click taken, call-out sent) before it expects
  the sheet. A click the picker did not take fails at once with the probe;
  only a click that picked the wrong thing is retried (Cancel).

## Limits

- UI-5: a world that stops or crash-restarts sends players back to the party;
  they press Play again once it is up.

- A game tab whose party page was closed cannot rejoin after two minutes
  (no fresh ticket); reopen the world from the party page.
- All game servers run inside the one app container; Edgegap scale-out needs a
  token (not set).
- Builds share the app's domain (opaque-origin sandbox only) until a separate
  build domain exists (`docs/launch.md` "Needs Mike"). Builds have no
  persistent `user://` storage on an opaque origin.
- Games cannot bring a custom HTML shell or export template.
- Call-outs from a world tab need it opened by "Join world" in the party tab:
  when a popup blocker or a middle-click opens the tab without the script, the
  world has no opener: its call-outs are not received and it cannot ask for
  fresh tickets, so it plays on the link's own ticket (a rejoin after two
  minutes needs "Join world" again).

## Borrowed from

- T-15f: Playwright's guidance to wait on the app's state with web-first
  assertions and `expect.poll`, not timeouts or retries
  (<https://playwright.dev/docs/best-practices>, "Use web first
  assertions"; <https://playwright.dev/docs/test-assertions#expectpoll>).

- T-26d: OWASP HTML5 Security Cheat Sheet (sandboxed iframes: never combine
  `allow-scripts` with `allow-same-origin`) and MDN's CSP `sandbox` directive
  (an opaque origin for a top-level document too); itch.io's model for HTML5
  uploads (<https://itch.io/docs/creators/html5>: the game runs in an iframe
  served from a CDN domain apart from itch.io's own pages), which is the
  separate-domain step parked in launch.md; Godot's "Exporting for the Web"
  docs (custom HTML shells, head include and templates are preset options,
  so the preset is code); OWASP's zip-slip (path traversal in archive
  extraction) guidance for why a party-named template zip is refused.

Godot's high-level multiplayer API. Genex's Colyseus route was considered and
not taken for games (web export risk).

UI-5 (spec row 9): building inside the world while friends play (Spawn,
[spawn.co](https://www.spawn.co/)); UEFN live edit; one colour per friend on
avatars and toasts (Roblox Team Create,
[collaboration docs](https://create.roblox.com/docs/projects/collaboration)).
