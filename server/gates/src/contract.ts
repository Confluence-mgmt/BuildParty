// T-95: the plan's checkable contract (research items 5 and 7). Written at
// plan time, from the request and the UNCHANGED game, before any worker
// codes: one to four scenarios in the input-demo format (src/demo.ts), each
// with the values the change must produce ("a new game has 5 lives", "the
// critter's top speed is about 110 px/s, twice the base 55"). The gate, not
// the worker, owns it: it is never read from the worker's copy, it is
// replayed on the copy after the build, and any failing expectation rejects
// the change at the playtest gate with the measured value as feedback.
//
// Why: T-92's wrong-change set showed the worker's own demo cannot catch a
// wrong change. Its expectations are the worker's belief about what it
// built (a lower bound, its own value), so a 3x speed passes "faster than
// base", and the T-47 mutant check only asks that the demo differs from the
// unchanged game, which every wrong change except a no-op does.
//
// A contract is valid only if it FAILS on the unchanged game (else it checks
// nothing the change must do): `contractProblems` and `worker-eval contract-check`.
import { z } from "zod";
import { DemoSchema, type Demo } from "./demo.ts";
import type { DemoReport } from "./types.ts";

export const ContractSchema = z
  .object({
    version: z.literal(1),
    /** What the plan promised, in one plain sentence (shown in feedback). */
    promise: z.string().min(5).max(300),
    scenarios: z.array(DemoSchema).min(1).max(4),
    /**
     * Error lines the UNCHANGED game already logs in these scenarios (found at
     * plan time, by running them on it): a substring of each. Only those are
     * forgiven; any other error line fails the scenario.
     */
    allow_errors: z.array(z.string().min(10).max(200)).max(5).optional(),
  })
  .strict();

export type Contract = z.infer<typeof ContractSchema>;

export interface ContractFailure {
  scenario: number;
  title: string;
  failed: { label: string; detail: string }[];
}

/** Parse a contract; errors in plain words. */
export function parseContract(raw: unknown): { ok: true; contract: Contract } | { ok: false; error: string } {
  const r = ContractSchema.safeParse(raw);
  if (r.success) return { ok: true, contract: r.data };
  return { ok: false, error: r.error.issues.slice(0, 5).map((i) => `${i.path.join(".") || "(top)"}: ${i.message}`).join("; ") };
}

/**
 * Did one replayed scenario hold? Every expectation passed and the run was
 * clean, where "clean" forgives only error lines the contract lists as the
 * unchanged game's own (allow_errors).
 */
export function scenarioOutcome(r: DemoReport, allow: string[] = []): { ok: boolean; failed: { label: string; detail: string }[]; broken?: string } {
  const failed = r.demo.results.filter((x) => !x.ok).map((x) => ({ label: x.label, detail: x.detail }));
  const foreign = r.errors.filter((e) => !allow.some((a) => e.includes(a)));
  const otherCheck = r.checks.find((c) => !c.ok && c.name !== "no-errors" && c.name !== "demo");
  const broken = otherCheck
    ? otherCheck.detail
    : foreign.length
      ? `error while playing: ${foreign[0].slice(0, 200)}`
      : !r.demo.ok && !failed.length
        ? "the scenario did not run to its end"
        : undefined;
  return { ok: !broken && !failed.length && r.demo.ok, failed, ...(broken ? { broken } : {}) };
}

/** The scenario's name for feedback. */
export const scenarioTitle = (d: Demo, i: number) => d.title ?? `scenario ${i + 1}`;

/** What a rejected change is told: the promise, then each failing check with its measured value. */
export function contractReason(c: Contract, failures: ContractFailure[]): string {
  const lines = failures.flatMap((f) => f.failed.map((x) => `${f.title}: ${x.label} (${x.detail})`));
  return `The change does not do what the plan promised (${c.promise}): ${lines.slice(0, 4).join("; ")}${lines.length > 4 ? `; and ${lines.length - 4} more` : ""}.`;
}
