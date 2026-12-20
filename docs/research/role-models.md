# Role models in a party: what shipped products do (T-96)

Short research, Dec 19 2026, before putting the real Director, Producer and
buddy models into the T-94 party runs. Question: how do shipped AI
game-makers and multi-agent products run their "role" models (planner,
producer, chat buddy), and what should BuildParty copy before paying for
live runs?

## What others do

- **Plan small, then build one checkable task at a time.** Summer Engine's
  "first playable plan" ships a brief (player action, goal, end condition,
  view, controls, one platform) plus a JSON plan. The first build is one
  round, one core action and one space, with no shops, levels or accounts.
  Each task returns a reviewable result (files changed, run result, known
  problems) and is checked on the running build ([Summer Engine][se]).
- **Planner trees fail in known ways.** DreamGarden (a game planner that
  turns one prompt into a plan tree of tasks) reports these failures: it
  over-splits simple steps, invents tasks the workers cannot do (lighting,
  fog, skyboxes), ignores depth and branching limits, and drops the user's
  style requests while splitting. Users valued seeing the plan and wanted
  to step in at the plan level ([DreamGarden][dg]).
- **Simplest pattern that works; route by difficulty.** Anthropic's agent
  guide uses orchestrator-workers for unpredictable subtasks, routing so
  that small, cheap models take easy turns, and an evaluator loop only
  where there are clear criteria. Add complexity only when a measurement
  shows it helps ([Anthropic][ae]).
- **Production multi-agent lessons** say the same: give each role a narrow
  output contract (structured JSON), log every handoff, and treat a role's
  bad output as a typed error, not a crash ([Toucan][tc]).

## What this means for BuildParty

BuildParty already follows most of this. The Director (Opus) merges pitches
into one game. The Producer (Opus) writes a short plan from a fixed task
menu (kit task, core loop, then mechanics; T-94 first playable after 3
tasks). The buddy and call-out models (Haiku or Sonnet) word short replies.
Each role returns structured output with a fake fallback. The gaps are:

1. **No live measurement of the role models in a real party.** The T-94 runs
   used rule-based models end to end. Measure them on the same bar before
   changing anything (this task).
2. **The plan must stay inside the worker menu.** DreamGarden's "invented
   tasks" failure maps onto our planlint (T-47). Count planlint rejections
   in the live runs.
3. **Keep the user's words.** DreamGarden's dropped-style failure means the
   live runs should check that the plan and the first task carry the
   pitch's words (title, theme).
4. **Cost.** Route small turns to Haiku (already done for the buddy) and keep
   Opus to one Director call and one Producer call per party.

## Decision

Run the real Director, Producer, buddy and call-out models in party runs
behind a flag (`party-run.txt`: `<n> live-models`). Measure them on the
platformer and arena scenarios against the same bar (7 of 10, at most $3 a
run). Change prompts only for failures the runs show.

[se]: https://www.summerengine.com/blog/making-games-in-the-age-of-superintelligence.md
[dg]: https://arxiv.org/html/2410.01791v2
[ae]: https://www.anthropic.com/engineering/building-effective-agents
[tc]: https://www.toucantoco.com/en/blog/error-handling-observability-multi-agents-system
