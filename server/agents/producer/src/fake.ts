// Fakes for tests: scripted Art Director and Producer models, and a harness runner.
import type { HarnessCall, HarnessOutcome, HarnessRunner } from "./adapter.ts";
import type { ArtDirectorModel, StyleOption, StyleRequest } from "./art-director.ts";
import type { ProducerModel, SplitDraft, SplitRequest } from "./producer.ts";

export class FakeArtDirectorModel implements ArtDirectorModel {
  requests: StyleRequest[] = [];
  constructor(private options: Omit<StyleOption, "id">[] | null) {}
  async styleOptions(req: StyleRequest) {
    this.requests.push(req);
    return this.options;
  }
}

/** Returns the scripted drafts in order (null = "no answer", the rules take over). */
export class FakeProducerModel implements ProducerModel {
  requests: SplitRequest[] = [];
  constructor(private drafts: (SplitDraft | null)[]) {}
  async split(req: SplitRequest) {
    this.requests.push(req);
    return this.drafts.shift() ?? null;
  }
}

/** Records every call; `fail` lists task ids (Board ids) that fail the given gate. */
export function fakeHarness(fail: Record<string, "build" | "playtest" | "reviewer"> = {}): HarnessRunner & { calls: HarnessCall[] } {
  const calls: HarnessCall[] = [];
  const run = async (c: HarnessCall): Promise<HarnessOutcome> => {
    calls.push(c);
    const gate = fail[c.taskId];
    if (!gate) return { status: "passed", cost: { usd: 0 } };
    const order = ["build", "playtest", "reviewer"] as const;
    const i = order.indexOf(gate);
    return {
      status: "failed",
      failedGate: gate,
      attempts: [{ gates: order.map((g, j) => ({ gate: g, ok: j < i, skipped: j > i })) }],
      failureReport: `${gate} gate failed`,
    };
  };
  return Object.assign(run, { calls });
}
