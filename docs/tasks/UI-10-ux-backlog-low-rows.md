# UI-10: fix the UX backlog's three low rows

Repo: Confluence-mgmt/BuildParty ONLY. Set BP_TASK=UI-10. Allowed protected paths: none.
Rules: the M6 brief README "Rules for every UI task" and the hybrid UI spec v1.
After UI-9. Fake models only, $0 (no harness-live, worker-eval or gates-replay runs).

## Do

Fix rows 7 to 9 of [docs/ux-backlog.md](../ux-backlog.md), so the backlog is empty:

- Row 7: once the game is built and every lane is Ready, the build lanes collapse to
  one "3 of 3 lanes ready" line (with "Show lanes" to open them), so a phone
  reaches the save points without scrolling past three lane columns.
- Row 8: the style reveal reads "<look> wins!" and, when time ran out or the host
  revealed early, names who didn't vote: "(Mike didn't vote, so they took the
  recommended look.)". The answer carries an optional `defaulted` list of
  member ids (additive protocol field) from the Producer.
- Row 9: a gallery tile with no cover uses its kit's thumbnail; the landing's starter
  tiles use their kit's thumbnail too. The big letter stays only when there is
  neither.

## Done when

- Unit tests and the UI-7 journey (`app/web/tests/e2e/journey.spec.ts`) check
  each fix and fail on the UI before it.
- `ci` is green. Before/after screenshots in the PR. Docs updated; the backlog
  marks rows 7 to 9 fixed.
