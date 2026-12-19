# UX findings

One report per persona playtest run (T-55, see
[persona playtests](../features/persona-playtests.md)). Each report has a
journey timeline with screenshots, findings by severity (repro, screen, the
persona's words, a suggested fix), fun and clarity scores, and the cost.
Next to each report, `<name>/findings.json` is the machine-readable version
for the coordinator (findings, scores, tasks), `<name>/transcript.json` is the
full run (re-judge it with `rejudge`), and `<name>/shots/` holds the kept
screenshots.

Names: `<date>-<scenario>[-seeded-<bug>][-dry].md`. Dry runs use the free
heuristic stand-in against the test fixture and cost $0; live runs use Claude
personas on the real stack and are logged in
[the spend log](../spend-log.md).

The runner adds each new report to the list below.

## Reports

- [2026-12-17 calibration (dry): 3 of 3 seeded bugs found](2026-12-17-calibration-dry.md)
- [2026-12-17 Fixture: a host and a friend (seeded: broken-invite), dry](2026-12-17-host-and-friends-seeded-broken-invite-dry.md)
- [2026-12-17 Fixture: first-time phone user (seeded: silent-wait), dry](2026-12-17-first-time-phone-seeded-silent-wait-dry.md)
- [2026-12-17 Fixture: first-time phone user (seeded: hidden-primary-button), dry](2026-12-17-first-time-phone-seeded-hidden-primary-button-dry.md)
