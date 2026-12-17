// Fake buddy model for tests: no API key, no network. Records every call and
// charges a fixed fake cost per call to the member's meter, so spend caps can be tested.
import { FakeModel } from "../../../flow/src/fake.ts";
import type { FlowModel } from "../../../flow/src/model.ts";
import type { ConsentAnswer, ConsentRequest } from "./consent.ts";
import type { BuddyModel, ChatRequest, ModelContext, PitchDraft, PitchRequest, Route, RouteRequest, SpendMeter } from "./model.ts";

export interface FakeBuddyScript {
  chat?: (req: ChatRequest) => string | null;
  route?: (req: RouteRequest) => Route | null;
  summarize?: (req: ModelContext & { authorName: string; title: string; oneLine: string }) => string | null;
  pitch?: (req: PitchRequest) => PitchDraft | null;
  /** T-16 consent classifier; absent: null (unsure, so the built-in re-ask runs). */
  consent?: (req: ConsentRequest) => ConsentAnswer | null;
  /** Fake cost per call in USD (default 0.001). */
  costUsd?: number;
}

export class FakeBuddyModel implements BuddyModel {
  calls: { kind: string; req: unknown }[] = [];
  readonly flow = new FakeModel();
  constructor(private meter?: SpendMeter, private script: FakeBuddyScript = {}) {}

  private charge(kind: string, req: unknown): void {
    this.calls.push({ kind, req });
    if (this.meter) this.meter.spentUsd += this.script.costUsd ?? 0.001;
  }
  count(kind: string): number {
    return this.calls.filter((c) => c.kind === kind).length;
  }

  async chat(req: ChatRequest): Promise<string | null> {
    this.charge("chat", req);
    return this.script.chat ? this.script.chat(req) : req.draft;
  }
  async route(req: RouteRequest): Promise<Route | null> {
    this.charge("route", req);
    return this.script.route ? this.script.route(req) : null;
  }
  async summarizeCard(req: ModelContext & { authorName: string; title: string; oneLine: string }): Promise<string | null> {
    this.charge("summarize", req);
    return this.script.summarize ? this.script.summarize(req) : `${req.authorName} wants ${req.oneLine.toLowerCase()}`;
  }
  async writePitch(req: PitchRequest): Promise<PitchDraft | null> {
    this.charge("pitch", req);
    if (this.script.pitch) return this.script.pitch(req);
    if (req.change && req.current) return { title: req.current.title, oneLine: `${req.pitch.replace(/[.!]+$/, "")}, reworked: ${req.change}`.slice(0, 200) };
    return { title: "Moonlit Garden Run", oneLine: `${req.pitch.replace(/[.!]+$/, "")}, with ${req.mechanics.length} simple moves.` };
  }
  flowModel(): FlowModel | undefined {
    return this.flow;
  }
  async consent(req: ConsentRequest): Promise<ConsentAnswer | null> {
    this.charge("consent", req);
    return this.script.consent ? this.script.consent(req) : null;
  }
}
