// A scripted DirectorModel for tests: returns queued answers in order, or
// null (built-in judgment) when the queue for that call is empty.
import type { CounterRequest, DirectorModel, FoldInRequest, InspireRequest, MergeRequest } from "./model.ts";

export interface FakeScript {
  merge?: unknown[];
  inspire?: unknown[];
  foldIn?: unknown[];
  counter?: unknown[];
}

export class FakeDirectorModel implements DirectorModel {
  calls: { merge: MergeRequest[]; inspire: InspireRequest[]; foldIn: FoldInRequest[]; counter: CounterRequest[] } = { merge: [], inspire: [], foldIn: [], counter: [] };
  constructor(private script: FakeScript = {}) {}

  async merge(req: MergeRequest): Promise<unknown | null> {
    this.calls.merge.push(req);
    return this.script.merge?.shift() ?? null;
  }

  async inspire(req: InspireRequest): Promise<unknown | null> {
    this.calls.inspire.push(req);
    return this.script.inspire?.shift() ?? null;
  }

  async counter(req: CounterRequest): Promise<unknown | null> {
    this.calls.counter.push(req);
    return this.script.counter?.shift() ?? null;
  }

  async foldIn(req: FoldInRequest): Promise<unknown | null> {
    this.calls.foldIn.push(req);
    return this.script.foldIn?.shift() ?? null;
  }
}
