# Usage (was budget)

## What it does

Tracks what every party's AI work costs, per party, lane, agent and task, and
keeps a party inside its limit: the host is warned at 80%, new jobs wait at
100%, and big builds ask first. Players and hosts see usage, never money
(T-48 reframes the meter from "budget" to "usage").

## How it works

- `server/budget/src/`: `meter.ts` (the party's meter: 80% warning, jobs
  wait at 100%, cost asks, admission control: estimate plus spent plus running
  estimates must fit), `registry.ts` (`withCost` scopes; spend outside a scope
  goes to the party's `unscoped` or the `_global` bucket), `spend.ts`
  (`meterClient` wraps every model client), `store.ts` (SQLite `budget_costs`),
  `routes.ts` (`GET/POST /parties/:id/budget`).
- Decisions: [0032b](../decisions/0032b-budget-meter.md),
  [0032c](../decisions/0032c-budget-gaps.md).

## How to test it

- `make budget-test`; `tests/test_edge_cases.py` (one test per spec edge case).

## Limits

- Cost per real party is not measured yet (needs live runs).

## Borrowed from

Our own.
