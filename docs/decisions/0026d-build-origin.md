# 0026d: the server owns the export preset; party builds never run on the app origin

- Status: accepted (T-26d, Dec 17 2026)
- Context: spot-check of PR 67 and PR 68 (`build-process/spot-checks/pr67-pr68.md`,
  findings 1, 2, 3, 5a, 6), reproduced with stock Godot 4.6.3 on main @ 099560a.

## Problem

1. Every web export used the party's own `export_presets.cfg`. Godot unpacks
   `custom_template/release|debug` into the export folder without a `..`
   check, so a PNG+zip polyglot wrote any file the server's user can write
   (the database, other parties' games, backups, the Godot binary). Our test
   reproduces it (`server/app/tests/godot/export-presets.test.ts`, control run).
2. `html/custom_html_shell` (and `head_include`, the PWA icons) copied any
   readable server text file into the published `index.html`.
3. Party builds at `/party-worlds/*` and a party's unpublished `/play/<slug>/`
   were served without a sandbox on the app's own origin: game code
   (`JavaScriptBridge.eval`) could read every `buildparty.seat.*` token in
   localStorage and call the API with the session cookie.
4. The live world's export (live.ts) had none of webbuild.ts's hardening, and
   it copied the running world's `.godot/` caches into the editor run.

## Decision

- **Server-owned preset.** Every web export replaces the scratch copy's
  `export_presets.cfg` with `serverWebPreset()`
  (`server/engines/godot/presets/web.ts`): Web, release, stock templates and
  shell, no head include, PWA off. Only the party's include and exclude
  filters carry over, checked as globs inside the game; `.buildparty/*` is
  always excluded. A party preset that sets any of those options (in any
  preset, quoted or escaped keys, repeated keys) is refused with a reason, so
  the buddy can explain it.
- **One export path.** `exportWeb()` (server/engines/godot/webexport.ts since T-34, reached through the Godot adapter) is the only Web export:
  copy without `.git`, `build/` and `.godot/`, editor-code check, server preset,
  scrubbed env in its own user and PID namespace, prlimit, process-group kill,
  one at a time. The live world calls it. T-26c's sandbox goes inside it.
- **Opaque origin for every build.** `BUILD_HEADERS`
  (`server/gallery/src/build-headers.ts`: CSP `sandbox allow-scripts
  allow-pointer-lock allow-popups`, never `allow-same-origin`; CORS `*`; CORP;
  nosniff) on every `/party-worlds/*`, `/play/*` (gallery or not, published or
  not) and `/worlds/*` response, error pages included.
- **"Join world" keeps the top-level tab** (the world e2e drives it; an iframe
  would need a relay page). The page is sandboxed by its CSP, so it cannot
  navigate the party tab (no `allow-top-navigation`, no
  `allow-popups-to-escape-sandbox`). Its settings (server URL with the world
  ticket, game token, name, base) travel in the **URL fragment**, which the
  browser never sends to a server; kits read the fragment, then the query.
  Call-outs go to `window.opener` by `postMessage` (target: the app origin);
  the party tab takes origin-`null` messages only from a window it opened
  with `openWorld()` or a frame of its own page. T-24e's fresh world tickets
  use the same path (the answer goes to that checked window with targetOrigin
  `*`, since an opaque origin cannot be named; BroadcastChannel cannot cross
  from an opaque origin). "Play here" frames carry
  `sandbox="allow-scripts allow-pointer-lock"`.
- **No credentialed CORS anywhere.** Colyseus put `Access-Control-Allow-Origin:
  <request origin>` plus `Allow-Credentials: true` on every response of the app
  (found while testing this). Now: `*`, never reflected, never with credentials.
  Patch downloads allow the `X-BP-Game-Token` header. The `/play` WebSocket was
  already ticket-only (`proxy.ts` authorize); it reads no cookie.
- **`bp_session` is `SameSite=Strict`.** The OAuth state and device cookies stay Lax.

## Consequences

- A party that needs a custom HTML shell or template cannot have one. If that
  is ever wanted, the server will offer vetted shells, never party files.
- Builds on an opaque origin have no persistent `user://` (IndexedDB is
  unavailable); worlds keep state on the game server, so nothing relied on it.
- A link into the app from another site lands signed out on its first page view
  (Strict). Passkey sign-in is same-site, so it is unaffected.
- Discord (OAuth) linking: the provider's redirect back is cross-site, so it
  arrives without the Strict session; the session that started the flow is
  kept by its state for 10 minutes (server/auth/src/router.ts).
- Keeping the opener puts the world tab in the party tab's browsing-context
  group (possibly one process); the separate build domain removes that.
- Games post to the party page with targetOrigin `location.origin`, which is
  the URL's (the app's) origin, not the opaque `self.origin`. When builds move
  to their own domain, callout.gd and net.gd must name the app's origin instead.
- Long term: serve builds from a separate domain (parked in `docs/launch.md`
  "Needs Mike"); the CSP sandbox stays as the second wall.
