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
reviewer) must beat it. It is pending until the first sweep on main.

| Date | Run | Label | Worker model / effort | Commit | Tasks | pass@1 | Solved (verifier, any gate verdict) | Gates precision / recall | Reviewer precision / recall | Cost |
|---|---|---|---|---|---|---|---|---|---|---|

## Re-judge runs

None yet.
