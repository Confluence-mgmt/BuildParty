# 0095: the gate checks what the plan promised, not what the worker claims

Status: accepted (T-95, orchestrator call, reversible). Follows research
items 4, 5 and 7 (`docs/research/reliability-best-practices.md`, PR 124).

## Problem

On T-92's wrong-change set (26 correct, 38 wrong attempts, labelled by the
hidden verifier) the code gates accepted every correct change and caught
none of the 38 wrong ones (precision 41%). The real reviewers, measured on
the same set for $5.17 (run 50447009851), catch wrong changes but reject
most correct ones: classic precision 80% / recall 27%, code-first 100% /
40%. No reviewer configuration meets the bar.

Why the mutant check (T-47) misses the 38: it asks "does the worker's demo
behave differently on the unchanged game, or hands-off?". Every wrong
change but a no-op does differ from the base (a wrong value, half a job, a
change in the wrong place all move something), and the worker's
expectations encode the worker's own belief ("speed went up", "a label
exists"), so a wrong change passes its own demo. Since T-54e a failed
mutant check is a "should" note, so even the 3 no-ops pass. The check
proves the change did *something*, never that it did *what was asked*.

## What we chose

- **A plan-time contract** (`server/gates/src/contract.ts`,
  `ContractSchema`): `promise` (one line, what the change must do),
  1 to 4 `scenarios` in the existing demo format (DemoSchema), optional
  `allow_errors` (error lines the base game already prints). The contract
  is written before the work, by whoever plans it, and the worker never
  sees or edits it.
- **The gate replays it on the copy** (`GateInput.contract`, pipeline step
  after the worker demo): each scenario runs through the same playtester as
  demos (`games/_shared/demo/demo.gd`); any failed expectation, a crash, or
  an error outside `allow_errors` rejects at the `playtest` gate with the
  measured values ("The change does not do what the plan promised (...):
  <scenario>: <check> (<value>)"). No contract, no step: the party path is
  unchanged until the lead writes contracts.
- **New demo probes** so a contract can pin exact values: `text` (a shown
  label matched by regex, capture group read as a number), `children`
  (count of shown children), `first` (first node by group, script or class,
  optionally under a path), and `setup.set` (set an autoload property
  before the scene starts, e.g. the level index). Expectations use
  `eq`/`tolerance` for exact amounts, not lower bounds.
- **Checked against the verifier before use** (`worker-eval
  contract-check`): every task's contract must fail on the base game and
  pass on the reference solution. A base crash is allowed only when a
  scenario presses an input action the base does not define.
- **The bar is executable**: `worker-eval wrong-set-score --bar` (and
  `make gates-replay-set BAR=1`) exits non-zero unless recall is 100% and
  precision is at least 95%; `tests/contracts.test.ts` pins it.

## Honesty caveat

The 26 eval contracts were written by the same session that had read the
set's flaw notes, so the set replay with them is an **upper bound** on
what a planner's contract buys. The real test is lead-written contracts
(a small paid run) scored on the same set; that is the follow-up.

## Rejected

- **Tuning the reviewer prompt** to accept more: the reviewers' false
  rejects come from weak evidence (worker demos), not the prompt; a
  looser prompt would let the wrong-value changes through.
- **Stricter mutant check** (fail when expectations are lower bounds): it
  still judges the worker's own claim, and kills correct changes whose
  worker wrote a loose check.
- **Worker-visible contracts**: a worker that can read the contract can
  tune to it; the contract stays gate-side, as the verifier does.
