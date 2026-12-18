# 0055: persona playtests see only the screen, and findings are made by code first

Status: accepted (T-55, orchestrator brief, reversible).

## What we chose

- **The persona acts only on what a person could see.** Each turn it gets a
  screenshot, the accessibility tree and a numbered list of visible,
  reachable controls; it acts by number. Refs are rebuilt every turn and kept
  page-side; test ids, selectors and app APIs never reach it. A ref that is
  not on screen, or a link that was never shown, is refused and logged.
- **Bugs for calibration are injected into the browser, not the product.**
  The three seeds (invisible primary button, a request held 60 s, invite
  lookups answering 404) are Playwright init scripts and routes, so
  calibration never needs a product branch and works on any build.
- **Findings come from code rules, then an optional cheap judge.** Notes
  (the persona's and the automatic ones: waits, dead ends, content level,
  page errors) become one finding per problem and screen with a fixed
  severity rule. A live run asks Claude Haiku 5.5 to re-rate on Nielsen's
  scale; "unknown" keeps the code's rating and a content-level break stays
  high. Calibration is scored by code (each seed lists which finding kinds
  and words count).
- **`findings.json` is the contract with the coordinator**: findings with
  id, severity, kind, repro, screen, quote and fix, plus `tasks` (high and
  medium findings as task proposals with an acceptance line). Its schema is
  `FindingsFile` in `tools/persona-playtest/src/schema.ts`.
- **`ci` stays dry**: a scripted model and a free heuristic stand-in on a
  fixture page. Live runs are manual, capped per scenario, refused near the
  $180 stop, and logged in the spend log.

## Why

Real-user testing is the gap Mike named; persona agents are the cheapest way
to get it before there are users (UXAgent's result). Acting through the
screen only is what makes a finding mean something for a person. Code-first
findings keep reports repeatable and let stored runs be re-judged for cents.

## Not chosen

- Computer-use pixel clicking (the `computer` tool): slower and costlier per
  step; the numbered list covers web UI. Revisit for in-game play.
- One model call grading everything: the eval guidance is to isolate
  dimensions and keep a code baseline.
