# 0005: Preview hosting on Cloudflare Pages

- Status: accepted
- Date: 2026-12-17
- Decided by: orchestrator plan (T-04 brief), Mike supplies the account

## Context

M1 ends when Mike opens a hosted link on his phone and plays a game. Every
PR also needs its own playable link so reviewers and friends can try a change
before it merges. The repo is private on a free GitHub plan.

## Decision

Host the Godot web exports on **Cloudflare Pages**, deployed from GitHub
Actions with `cloudflare/wrangler-action` (`.github/workflows/preview.yml`).

| Option | Why not / why |
|---|---|
| GitHub Pages | Needs a paid plan for a private repo; no per-PR previews |
| Netlify free | Works, but lower free build limits and no edge advantage |
| Cloudflare Pages | Free, preview alias per branch, stable production URL, `_headers` file, deploys from Actions (no sandbox network needed) |

- One site, project `buildparty`: `/` lists games, each game at `/<game>/`.
- PRs deploy to branch `pr-<number>`, alias `https://pr-<number>.<project>.pages.dev`.
  One PR comment (marker `buildparty-preview`) is updated in place.
- `main` deploys to production `https://<project>.pages.dev`. Cloudflare may
  add a suffix if `buildparty.pages.dev` is taken; the workflow reads the real
  host from wrangler's output, so the job summary is the source of truth.
- The workflow is separate from `ci.yml`: a hosting outage or a missing
  secret never turns the required `ci` check red. Without the secrets the
  `deploy` job skips with a notice.
- Every run builds the site and opens it in headless Chromium from a local
  server (desktop and Pixel 7 viewports), so the site is checked even without
  secrets. After a deploy the live URL gets the same check plus a 200 check
  on the page, `.js`, `.wasm` and `.pck`. Godot "started" means its loading
  overlay `#status` was removed with no page errors.

## File size limit (found in T-04b)

Cloudflare Pages rejects any file over 25 MiB, and Godot 4.6.3's
`index.wasm` is about 36 MiB. `build_site.py` gzips any `.wasm` or `.pck`
over 20 MiB to `<name>.gz` (the wasm drops to roughly a quarter) and injects
`bp-gzip-shim.js` before Godot's loader: it wraps `fetch` so a request for
`index.wasm` loads `index.wasm.gz` and returns the bytes decompressed with
`DecompressionStream` (all current browsers, iOS Safari 16.4+). No Worker or
second host needed, and the same site is browser-checked locally in CI. A
custom, smaller Godot web template is the long-term fix if load time matters.

## Threads and headers

Exports stay **single-threaded** (`variant/thread_support=false`, T-02). They
need no COOP/COEP headers, work on every phone browser (iOS Safari included)
and inside iframes. `_headers` ships with COOP/COEP commented out; set
`BP_PREVIEW_COOP_COEP=1` for `scripts/preview/build_site.py` if a game ever
needs a threaded export. Turning it on breaks embedding the game in pages
that are not cross-origin isolated.

## Needs from Mike

Repo secrets (Settings, Secrets and variables, Actions):

- `CLOUDFLARE_ACCOUNT_ID`: Cloudflare dashboard, Workers and Pages, right sidebar.
- `CLOUDFLARE_API_TOKEN`: My Profile, API Tokens, Create custom token,
  permission Account, Cloudflare Pages, Edit, on his account only.

The first deploy creates the Pages project if it does not exist.

## Consequences

- Preview links are public (anyone with the URL). Fine for M1 test games;
  add Cloudflare Access later if a game must stay private.
- The workflow re-exports each game with the same script and caches as
  `ci.yml`, instead of pulling `ci.yml`'s artifact: a `workflow_run` trigger
  only runs from `main` (so it could not be proven in its own PR), and a job
  inside `ci.yml` must feed the `ci` gate (T-02 test), which would let a
  deploy failure block merges.
