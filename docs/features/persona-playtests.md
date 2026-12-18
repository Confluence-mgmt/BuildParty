# Persona playtests

## What it does

Claude playtesters stand in for real people before there are real people.
Each persona (a first-time phone user, a host with three friends, a kid at the
Everyone content level, a friend joining from an invite) is a Claude agent
driving its own real browser through the product the way that kind of user
would, using only what is on screen. It reports where the product confuses,
blocks, bores or delights them, with a screenshot and repro steps for each
problem, fun and clarity scores, and the cost. Findings come out as a markdown
report in [docs/ux-findings](../ux-findings/README.md) and a `findings.json`
the coordinator turns into task briefs. Task: [T-55](../tasks/T-55-persona-playtests.md). Decision: [0055](../decisions/0055-persona-playtests.md).

## How it works

- **Personas** are `evals/personas/<id>.md`: front matter (goal, patience,
  tech comfort, device, how they talk to their buddy, what success means, how
  long they wait before giving up, and a free "dry" stand-in) and a prompt
  body. **Scenarios** are `evals/personas/scenarios/<id>.json`: actors (who,
  device, start now or from an invite, join delay, a brief such as "you
  disagree with the pitch"), content level, step, time and cost caps, and the
  wait threshold (30 s). Both are checked by zod schemas; a bad file fails
  with its name and every problem.
- **Seeing** (`tools/persona-playtest/src/see.ts`): each turn the persona
  gets a JPEG screenshot, Playwright's accessibility tree, the visible text,
  and a numbered list of the controls a person could see and reach right now
  (in the viewport, at least 2 x 2 px, not hidden, combined opacity of at
  least 0.1, not `aria-hidden` or `inert`, not covered at its centre). Refs
  live in a page-side array, never in the DOM; no test ids or selectors reach
  the model.
- **Acting** (`act.ts`): click, type, push-to-talk `speak` (a stand-in
  microphone feeds the page's SpeechRecognition), keys for the game view,
  scroll, back, wait, `share` to the friends' group chat (only links that
  were on screen or copied) and `open_link` (only links a friend posted). Any
  other ref or link is refused, logged in the timeline and told to the model.
- **Driving** (`driver.ts`): one Playwright browser context per actor, at
  phone, tablet or desktop size, all running at once against the compose
  stack. Automatic notes: a wait over the threshold after an action with no
  visible answer (or only a loading sign), four actions in a row that change
  nothing (dead end), words above the party's content level on screen (from
  `evals/personas/content-levels.json`, ignoring what the persona typed
  itself), and page errors.
- **The live persona** (`claude.ts`): Claude Sonnet 5.5, low effort, one
  `act` tool call per turn (strict schema, `tool_choice: auto`, since forced
  tool choice is refused on Sonnet 5.5), the persona prompt cached, server
  fallback on refusals; a refusal or a malformed answer becomes a short wait.
  Memory is the last 12 steps as text.
- **Judging** (`judge.ts`): code turns notes into findings, one per problem
  and screen, with severity rules (content-level breaks and blocking dead
  ends are high; a silent wait is high, with a loading sign medium; confusion
  the persona recovered from is low), repro steps from the timeline, the
  screenshot, the persona's words and a suggested fix. Live runs then ask
  Claude Haiku 5.5 to re-rate severity on Nielsen's scale and re-word titles
  and fixes; "unknown" keeps the code's rating, and it can never lower a
  content-level break.
- **Report** (`report.ts`, `finish.ts`): summary, scores, findings by
  severity, delight, the journey timeline, the group chat, cost, calibration
  and tasks for the coordinator. Only useful screenshots are kept (each
  finding's screen, every 5th step, each actor's first and last), and the
  report is added to the folder index.
- **Calibration** (`seeds.ts`): three known UX bugs are injected into the
  browser context, never into product code: the primary button made
  invisible, a request held for 60 s with nothing on screen, and invite
  lookups answering 404. Each runs alone on the scenario whose path it sits
  on; the run passes when at least 2 of the 3 are found, scored by code.
- **Spend**: live runs need `ANTHROPIC_API_KEY` and `PERSONA_LIVE=1`.
  `make persona-playtest` sets `PERSONA_LIVE=1` itself (that make call is
  the opt-in; `DRY=1` turns it off). A run refuses to start when
  [the spend log](../spend-log.md) plus the scenario's cap would pass the
  $180 stop (`calibrate` checks its three caps together, $22). Pending rows
  count at their stated cap, else $15. A run stops when its metered cost
  reaches its cap, and its row is appended even if the run or the judge
  breaks half-way; the log's "Total metered" and "about $N" totals move with
  it. Cost is priced by the model that answered (a server-side fallback can
  answer from another model). `PERSONA_SPEND_LOG` points the guard at a copy
  of the log, for tests.
- **Reports never overwrite**: a second run on the same day gets a time
  suffix; `rejudge` rewrites a stored run in place.

## How to test it

- `make persona-test` (CI job `persona`, $0): the driver against a scripted
  page and mocked models: hidden, covered, zero-size and `aria-hidden`
  controls never reach the model, refused refs and unseen links, the wait
  detector and its control, content-level hits, push-to-talk, a host and a
  friend running at once with the invite shared from the screen; the report
  sections and `findings.json` from a fixture transcript; config validation;
  the spend stop (log parsing, pending rows, totals, and `run --live` /
  `calibrate --live` refusing at the line before a browser starts); the
  content check on a page longer than the model's view; exact-link
  `open_link`; the live model and judge with a mocked client; the seed
  scorer (screen and words, never repro text); and the dry calibration
  (finds 3 of 3 on the fixture, no cross-seed hits, nothing on a clean run).
- `cd tools/persona-playtest && npm run dry-calibration -- <dir>` writes the
  dry calibration reports (the samples in docs/ux-findings were made so).
- Live (paid, about $5 to $10 a scenario): start the stack with live models
  (`docker compose up` with `ANTHROPIC_API_KEY`), then
  `make persona-playtest SCENARIO=first-time-phone` (or `host-and-friends`,
  `kid-everyone`, `calibrate`), or run the `persona-playtest` workflow by
  hand. `DRY=1` runs the free stand-in against the real stack. Re-judge a
  stored run without a browser: `npx tsx src/cli.ts rejudge --run docs/ux-findings/<name> [--live]`.

## Limits

- The first live run waits for T-47, so parties use real buddies and real
  workers; until then only the dry harness has run, and the live persona and
  judge are tested against a mocked client only.
- The dry stand-in finds only blatant problems (a missing button, a silent
  wait, a dead end); judging confusion, boredom and fun needs the live model.
- The persona sees one screenshot per turn and remembers 12 steps as text, so
  it can miss motion and fast-changing game screens; inside the game view it
  can press keys and tap, not read the game's own state.
- Seeds fit the current web client's routes (`POST /parties`,
  `GET /invite/:token`, the "Start a party" button); change `seed_targets`
  in a scenario when those move.
- Workflow runs upload the report as an artifact; someone commits it and the
  spend row in a PR.

## Borrowed from

- UXAgent (Lu et al., CHI EA 2025, [arXiv 2502.12561](https://arxiv.org/abs/2502.12561)):
  persona-driven LLM agents on a real browser, a simplified page plus
  clickables per turn, a short memory stream, think-aloud notes and
  post-session scores. Our personas, notes and scores follow that shape.
- browser-use (MIT): visible, interactive elements get an index and the
  model acts by index, refs re-made every turn
  ([DOM representation](https://harish876.github.io/Tutorial-Codebase-Knowledge/Browser%20Use/04_dom_representation.html)).
- Anthropic's computer use guidance: screenshot after every action and check
  the result before the next step
  ([computer use tool](https://platform.claude.com/docs/en/agents-and-tools/tool-use/computer-use-tool)).
- Anthropic, "Demystifying evals for AI agents"
  ([post](https://www.anthropic.com/research/demystifying-evals-for-ai-agents)):
  graders with clear rubrics and an "unknown" way out, calibrate graders
  against known answers, and read the transcripts (our timeline and stored
  `transcript.json` with `rejudge`).
- Play2Code / PlaytestArena (GUI agents playtest builds through clicks and
  keys and return a play summary and fixes, never seeing the rubric;
  [arXiv 2605.28258](https://arxiv.org/html/2605.28258)): the "PlayProof-style"
  play check in the brief; we found no project by that exact name.
- Nielsen's severity ratings (frequency, impact, persistence; 0 to 4)
  ([NN/g](https://www.nngroup.com/articles/how-to-rate-the-severity-of-usability-problems/))
  for the judge's rubric.
