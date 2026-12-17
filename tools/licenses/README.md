# tools/licenses

Third-party licence report and check (T-42, decision 0042).

```sh
make licenses-test                          # unit tests + the check (in make test, so in ci)
node tools/licenses/licenses.mjs check      # fails on a disallowed or unknown licence
node tools/licenses/licenses.mjs report     # the whole report as JSON
```

- `policy.json`: allowed licences, tools-only licences, spelling aliases,
  reviewed exceptions (by package name, each with why) and folders skipped.
- `tools.json`: engines and build tools that are not npm packages.
- `licenses.mjs`: reads `vendor/LICENSES.md`, production packages from every
  `package-lock.json`, `tools.json`, kit `KIT.md` attribution and game asset
  manifests. `assets.mjs` groups one game's asset licences (shared with the
  web app's game page).

The `/legal/licenses` page is built from `buildReport()` by
`app/web/legal/vite-plugin.ts`, so nothing generated is committed.

**A dependency fails the check?** Pick another package, or, if the licence
is fine for how we use it, add an exception to `policy.json` with a `why`
and add the question to `docs/legal/QUESTIONS.md` for the lawyer.
