# server/budget (T-32b)

The host's budget meter: costs per party, lane, agent and task, an 80% warning,
a job queue at 100%, cost estimates that wait for the host's yes.

- `src/store.ts`: `MemoryCostStore`, `SqliteCostStore` (party SQLite).
- `src/meter.ts`: `PartyBudget` (`record`, `level`, `admit`, `raise`, `ask` /
  `answer`, `view`).
- `src/registry.ts`: `budgets` (one per party), `withCost` / `recordSpend`
  scope, `meteredRunner` and `admitted` wrappers for harness runners.
- `src/routes.ts`: `mountBudget(app, {store, ensureRoom, models})`, registered
  by one line in `server/app/src/server.ts`.

Tests: `make budget-test` (unit tests, then the routes and a mid-session join
through the real party server with fake models). Decision 0032b.

T-32c (decision 0032c): `src/spend.ts` (`meterClient`, one price table) meters
model clients without their own SpendMeter; spend with no scope goes to the
party's `unscoped` bucket or the global bucket (`GLOBAL_PARTY`), never
dropped; `admit()` takes an estimate (`Job.usd`, default one harness task)
and holds it while the job runs, so spent + holds + estimate stays within
the budget. `tests/gaps.test.ts` walks every model client in the repo.
