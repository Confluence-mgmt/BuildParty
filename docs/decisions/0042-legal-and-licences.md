# 0042: legal pages and the licence check

Status: accepted (T-42, orchestrator call, reversible). The legal **texts**
are drafts for Mike's lawyer; this decision is only about how they are kept
and shown, and how licences are checked.

## What we chose

- **Legal texts are Markdown in `docs/legal/`.** The web app imports them at
  build time (`app/web/legal/pages.ts`, Vite `?raw`) and renders them with a
  tiny text-only renderer (`LegalMarkdown`: headings, lists, quotes, tables,
  bold, code, links to `/legal/...` or `https://`; never HTML). The lawyer
  edits Markdown, not React. The Content Policy page is T-31's
  `docs/policy/content.md` as is, so the publish checks and the page never
  disagree.
- **Every page says DRAFT.** Each file starts with a "DRAFT, needs lawyer
  review. Not legal advice." quote, and the page shows the same banner
  (`role="note"`). Placeholders like `[Company legal name]` stay visible.
  No page claims compliance with a law (a unit test checks the wording).
  Open points live in `docs/legal/QUESTIONS.md` (Q1 to Q29).
- **One licence report, two uses.** `tools/licenses/licenses.mjs` (plain
  Node, no deps) reads `vendor/LICENSES.md`, every `package-lock.json`
  outside `tests/`, `tools/`, `vendor/`, `games/` (production packages only:
  `dev` entries and our own `@buildparty/*` skipped), `tools/licenses/tools.json`
  (Godot, GUT, the Roblox toolchain), kit `KIT.md` attribution and
  `games/*/.buildparty/assets.json`.
  - `make licenses-test` (in `make test`, so in `ci`) fails on any licence
    not in `tools/licenses/policy.json`'s allowed list, or none at all.
  - The `/legal/licenses` page gets the same report from a Vite plugin
    (`virtual:bp-licenses`) at build time, loaded lazily. Nothing generated
    is committed, so the page cannot go stale and parallel PRs that add a
    dependency never conflict on a generated file.
- **Allowed:** MIT, MIT-0, ISC, Apache-2.0, BSD-2/3-Clause, 0BSD, Unlicense,
  BlueOak-1.0.0, CC0-1.0, CC-BY-4.0, Python-2.0, Zlib. **Tools only:**
  MPL-2.0 (Rojo, Lune, Selene, StyLua run as build tools, never shipped).
  **Reviewed exceptions, by package name:** sharp's libvips binaries
  (LGPL-3.0-or-later, server only, dynamically linked) and the Claude Agent
  SDK (Anthropic commercial terms). Both are lawyer questions Q25 and Q26.
  A new exception needs a `why` in the policy and a line in QUESTIONS.md.
- **Game pages:** a "Licences" section on `/gallery/:slug` reads the game's
  asset manifest through the existing recipe endpoint (`recipe.assets`,
  T-29) only when opened, and groups files by licence
  (`tools/licenses/assets.mjs`, shared with the report).
- **Cookies:** essential only (`bp_session`, `bp_oauth` during a Discord
  sign-in, the CSRF header, local storage for seats and the device id), so a
  notice, not a consent banner. It sits in the footer, in the page flow,
  never over the app; "OK" is remembered in local storage
  (`buildparty.cookie-notice`), not in a cookie.
- **Footer on every page** (`SiteFooter` after the router's routes); the
  passkey sign-up form shows one consent line linking Terms and Privacy.

## Why

Markdown keeps the lawyer loop cheap. Checking licences from lockfiles needs
no network and no extra package, runs in about a second, and covers what
actually ships. Building the page from the same code at build time removes a
generated file that every dependency change would have to refresh.

## Later

- Roblox tools are `planned (T-35)`: T-35 re-checks each licence upstream
  when it pins them and sets `status` to `in use`.
- Self-service account deletion (Privacy says "email us" until then).
- Fill the placeholders after the lawyer's review; then drop the DRAFT
  banners in one PR.
