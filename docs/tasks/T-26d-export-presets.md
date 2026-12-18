# T-26d: server-owned export presets and a sandboxed build origin (3 HIGH)

- Wave: M3 wave 4g (parallel with T-26c) · Depends on: T-26b (PR 68/71), T-33 (PR 67)
- Allowed protected paths: none
- Source: spot-check of PR 67 and PR 68 (main @ 099560a), findings 1, 2, 3, 5a, 6,
  reproduced with stock Godot 4.6.3 (`build-process/spot-checks/pr67-pr68.md`).

## Goal

Party code (written by agents, and after a remix by another party) can neither
write or read server files through a web export, nor run on the app's origin.

## Do

1. **Server-owned Web preset.** Every web export (party builds in
   `server/app/src/webbuild.ts` and live-world builds in `server/app/src/live.ts`)
   overwrites `export_presets.cfg` in its scratch copy with a preset the server
   writes (`server/engines/godot/presets/`): Web, release, no custom templates,
   no custom HTML shell, no head include, PWA off, fixed icons. Only the
   party's include and exclude filters are kept, after a strict pattern check,
   and `.buildparty/*` is always excluded. A party preset that sets a custom
   template, shell, head include or PWA icon path is refused with a clear reason.
2. **One hardened export path.** The live world's export calls `exportWeb()`
   (namespaces, prlimit, process-group kill, one at a time).
3. **No editor caches from the live world.** `.godot/` is removed from the export
   copy before the check and the export.
4. **Builds never run on the app origin.** Every `/party-worlds/*` response and every
   `/play/*` response (published or not) carries the sandbox CSP and CORS headers
   (`BUILD_HEADERS`). The patch route answers CORS (preflight included, no
   credentials). "Join world" keeps the top-level tab (CSP sandbox, opaque
   origin); the world's settings (server, game token, name, base) travel in the
   URL fragment, never in storage or the query. Call-outs from the opaque world
   tab reach the party tab by `postMessage` to the opener, checked by window.
5. `bp_session` is `SameSite=Strict`. The /play WebSocket authenticates by ticket only.
6. Park "serve builds from a separate domain" in `docs/launch.md` "Needs Mike".

## Acceptance checks (tests)

- Zip-slip fixture (polyglot PNG+zip template with a `../` entry): with the
  server preset nothing is written outside the export folder; the party preset
  is refused. Real Godot.
- `custom_html_shell` fixture: `index.html` is the stock shell. Real Godot.
- Headers: `/party-worlds/*` and unpublished `/play/*` responses carry the CSP
  sandbox; a build page cannot read the app's localStorage or call an
  authenticated API (Playwright).
- The world e2e still passes: assets load through CORS without credentials, the
  settings arrive in the fragment, call-outs still open the sheet.
- The live export goes through `exportWeb` (spy) and `.godot/` is absent from the
  export input.

## Out of scope (T-26c)

`server/sandbox/`, launcher internals, ticket expiry and host-member checks
(finding 4), git env in versions.ts (finding 5b).
