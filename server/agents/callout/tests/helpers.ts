import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as board from "@buildparty/board";
import type { ActionResult } from "@buildparty/board";
import type { BoardState, CalloutRequest } from "@buildparty/protocol";
import { CalloutRouter, FakeCalloutModel, FileShotStore, type CalloutRunner, type RouterOptions } from "../src/index.ts";

export function ok(r: ActionResult): BoardState {
  if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  return r.state;
}

/**
 * Host Mike (m1), friends Ana (m2) and Bo (m3). Lanes: "enemies" owned by
 * Ana, "world" held by the Director. A task in each lane claims a file, then
 * the plan is approved.
 */
export function partyBoard(): BoardState {
  let s = ok(board.createBoard({ partyId: "p1", host: { id: "m1", name: "Mike" }, budgetUsd: 20 }));
  s = ok(board.join(s, { id: "m2", name: "Ana", buddy: { name: "Moss" } }));
  s = ok(board.join(s, { id: "m3", name: "Bo" }));
  s = ok(
    board.proposeTasks(s, {
      lanes: [
        { id: "enemies", name: "Enemies" },
        { id: "world", name: "World" },
      ],
      tasks: [
        { id: "P-01", laneId: "enemies", title: "Slimes", acceptance: ["slimes hop"], agent: "worker" },
        { id: "P-02", laneId: "world", title: "Coins", acceptance: ["coins spin"], agent: "worker" },
      ],
    }),
  );
  s = ok(board.claimLane(s, { laneId: "enemies", memberId: "m2" }));
  s = ok(board.claimPath(s, { path: "kit/scenes/Enemy.tscn", laneId: "enemies", taskId: "P-01" }));
  s = ok(board.claimPath(s, { path: "kit/coin.gd", laneId: "world", taskId: "P-02" }));
  s = ok(board.approvePlan(s, { actorId: "m1" }));
  return s;
}

/** A 1x1 JPEG as a data URL. */
export const JPEG =
  "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=";

export interface Harness {
  router: CalloutRouter;
  said: { to: string; text: string }[];
  state(): BoardState;
  events: board.BoardEvent[];
  model: FakeCalloutModel;
  jobs: Parameters<CalloutRunner>[0][];
  dir: string;
  lines(to: string): string[];
}

export function setup(opts: Partial<RouterOptions> & { start?: BoardState; runOk?: boolean } = {}): Harness {
  let st = opts.start ?? partyBoard();
  const said: { to: string; text: string }[] = [];
  const events: board.BoardEvent[] = [];
  const jobs: Parameters<CalloutRunner>[0][] = [];
  const dir = mkdtempSync(join(tmpdir(), "bp-callout-"));
  const model =
    (opts.model as FakeCalloutModel | undefined) ??
    new FakeCalloutModel((i) => ({ confirm: `Make the ${i.thing} slower?`, title: `Slow the ${i.thing} down`, acceptance: [`The ${i.thing} moves slower`, "Nothing else changes"] }));
  let n = 0;
  const router = new CalloutRouter({
    board: () => structuredClone(st),
    act: (action, input) => {
      const r = (board as unknown as Record<string, (s: BoardState, i: unknown) => ActionResult>)[action](st, input);
      if (r.ok) {
        st = r.state;
        events.push(...r.events);
      }
      return r;
    },
    say: (to, text) => void said.push({ to, text }),
    model,
    shots: new FileShotStore(join(dir, "shots"), "http://localhost:2567/callout-shots/p1"),
    run: async (job) => {
      jobs.push(job);
      return { ok: opts.runOk ?? true };
    },
    newId: () => `co_test${++n}`,
    now: () => 1000,
    ...opts,
  });
  return { router, said, state: () => st, events, model, jobs, dir, lines: (to) => said.filter((s) => s.to === to).map((s) => s.text) };
}

export function req(r: Partial<CalloutRequest>): CalloutRequest {
  return { text: "", chips: [], ...r } as CalloutRequest;
}
