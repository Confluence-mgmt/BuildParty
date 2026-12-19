# Blind v2 contracts (T-95)

The 26 contracts the lead model wrote from each eval task's request alone
with the v2 contract-writer prompt (`server/harness/agents/contract-writer/AGENT.md`),
in worker-eval run 50465433579 (`BLINDCONTRACT` lines in its job log).
One folder per task, `contract.json` in `ContractSchema` (`server/gates/src/contract.ts`).

Kept so the held-out score can be reproduced at $0:

```sh
make gates-replay-set ATTEMPTS=reference,held- CONTRACTS_DIR=evals/worker/blind-contracts/v2
```

Result (Dec 19): precision 96%, recall 92% on the 52 held-out wrong
attempts plus the 26 references. See `docs/progress/T-95.md`.
