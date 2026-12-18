# T-55: persona playtest agents

- Wave: M7 · Depends on: none to build (dry); T-47 for the first live run · Milestone: M7
- Allowed protected paths: .github/workflows/

## Goal

Claude playtesters stand in for real people. Each persona is a Claude agent
driving one real browser through the product the way a specific kind of user
would, using only what is on screen, and reports where it confuses, breaks or
bores them. Brief: `build-process/m7/T-55.md` (orchestrator files).

## Files

- `evals/personas/` (persona files and scenario configs)
- `tools/persona-playtest/` (driver, detectors, judge, report, runner)
- `.github/workflows/persona-playtest.yml` (manual only)
- `docs/features/persona-playtests.md`, `docs/ux-findings/` (one report per run)
- `Makefile` targets `persona-test` (dry, its own CI job `persona`) and `persona-playtest`

## Acceptance checks (each becomes a test or CI step, written first)

1. The persona driver works against a mocked model and a scripted page, and
   acts only through visible elements: hidden, covered, zero-size and
   `aria-hidden` elements never reach the model, and an action on a ref that is
   not on screen is refused and logged (asserted).
2. Waits over the threshold with no visible change are logged automatically;
   content-level violations are automatic high-severity findings.
3. Multi-persona scenarios run their browser contexts concurrently; a friend
   joins from an invite link the host shared from the screen.
4. The report generator produces the expected sections (timeline with
   screenshots, findings by severity with repro, screen, quote and fix, scores,
   cost) and a `findings.json` from a fixture transcript.
5. Scenario configs and persona files are validated (bad ones fail with a
   clear message).
6. Calibration: the 3 seeded UX bugs (hidden primary button, silent 60 s wait,
   broken invite) are injected without product code changes, and the
   calibration scorer matches findings to seeds (dry check: a heuristic
   persona finds at least 2 of 3 on the fixture page).
7. The live runner refuses to start without the key, an explicit opt-in, or
   when the spend log is within one run's cap of the $180 stop.

## Out of scope

- Product code changes (findings become tasks in the report; the coordinator
  turns them into briefs).
- The paid live run: it waits for T-47 so parties use real buddies and workers.
