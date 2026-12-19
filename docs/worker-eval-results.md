# Worker eval results

One row per sweep of the worker eval suite ([feature page](features/worker-eval.md)).
`make worker-eval` and the `worker-eval` workflow add the row; copy it here
by PR when the run happened in Actions.

- **pass@1**: gates accepted an attempt and the hidden verifier passes on it.
- **Solved**: the last attempt passes the verifier, whatever the gates said.
- **Precision / recall**, per attempt, against the verifier: precision = of
  the attempts accepted, how many really pass; recall = of the attempts that
  really pass, how many were accepted.
- Re-judge runs (`make reviewer-rejudge`) are listed under the table.

The **baseline** is the first row: T-54b (worker eyes) and T-54c (code-first
reviewer) must beat it.

| Date | Run | Label | Worker model / effort | Commit | Tasks | pass@1 | Solved (verifier, any gate verdict) | Gates precision / recall | Reviewer precision / recall | Cost |
|---|---|---|---|---|---|---|---|---|---|---|
| 2026-12-18 | [50216997114](https://github.com/Confluence-mgmt/BuildParty/actions/runs/50216997114) | baseline | default / default | 887c7af | 26 | **50%** | 100% | 100% / 21% | 100% / 68% | $10.95 |
| 2026-12-19 | [50430840567](https://github.com/Confluence-mgmt/BuildParty/actions/runs/50430840567) | T-54e infra_error + demo evidence (with T-54b tools) | default / default | 0b4394f | 26 | **96%** | 96% | 96% / 81% | 96% / 81% | $9.91 |

## What the baseline says (2026-12-18)

- **The worker is not the problem.** Every one of the 26 workers' last
  attempts passes the hidden verifier (Solved 100%), mostly on the first
  try. Only 13 were accepted (pass@1 50%).
- **The gates reject correct work.** Gates precision 100% (nothing wrong got
  through) but recall 21%: 48 of 61 correct attempts were rejected. 10 of
  the 13 failed tasks stopped at the **playtest gate**, mostly on the
  worker's own input demo, not the game: demo checks naming nodes that
  don't exist at that moment (`Players/1 not found` at 0 ms), comparing a
  bool with a number, or the 3D kits' movement probe ("the player can't
  move", open world). 3 stopped at the **reviewer** (scores 3 to 6 out of
  10) on work the verifier passes.
- By kind: UI 80%, tuning 56%, asset 50%, bug fix 40%, mechanic 20% (the
  kinds that need a demo do worst).
- Cost $10.95 for 26 tasks (about $0.42 a task), 1,179 turns, 76 minutes.
- Next: T-54b (worker sees and runs its own demo) and T-54c (code-first
  reviewer) should mostly raise gate recall; a fix to the demo checker
  (wait for nodes, number vs bool) and the 3D movement probe would too.

## What the T-54e sweep says (2026-12-19)

- pass@1 went from 50% to 96% (25 of 26) for $9.91. The gates now accept
  81% of correct attempts (was 21%): worker demos are evidence, not a gate,
  and the worker checks its own change with the gates' Godot.
- One false accept: brario-brick-ground (asset kind) passed every gate but
  failed the hidden verifier; asset tasks are 1 of 2. The eval still has
  almost no wrong changes (tn 0), so precision is not really measured: the
  wrong-change set (T-92) is the fix.

## Re-judge runs

None yet.

## T-53 role profiles A/B (pending)

Not run yet (coordinator hold, Dec 19 22:13: T-96 holds the runners and
budget). Plan: 6 role-shaped tasks on platformer and arena, generic worker
against `BP_ROLES=1`, about $10 to $15; keep a profile only if it beats
generic on pass@1 at a similar cost. Steps: [roles](features/roles.md) "A/B".
