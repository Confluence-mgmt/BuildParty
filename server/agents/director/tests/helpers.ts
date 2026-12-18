// A party on the real packages/board logic with the Director attached the way
// T-15 will wire it: every accepted action (members' and the Director's own)
// is saved, then its events are dispatched to the Director after the call.
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as board from "@buildparty/board";
import type { ActionResult, BoardEvent } from "@buildparty/board";
import type { BoardState, Card } from "@buildparty/protocol";
import { parseGameSoul } from "../../../flow/src/outputs.ts";
import { validate } from "../../../flow/src/schema.ts";
import { Director, type DirectorOptions } from "../src/director.ts";
import type { DirectorModel } from "../src/model.ts";
import type { DirectorLink, Timers } from "../src/types.ts";

/** The Board actions agents may run, by name (same names as T-10's server/app/src/party.ts). */
const ACTIONS: Record<string, (s: BoardState, input: any) => ActionResult> = {
  join: board.join,
  leave: board.leave,
  addCard: board.addCard,
  vote: board.vote,
  mergeCards: board.mergeCards,
  tally: board.tally,
  setMode: board.setMode,
  startPhase: board.startPhase,
  setConnected: board.setConnected,
  pushStatus: board.pushStatus,
  startVote: board.startVote,
  endVote: board.endVote,
};

/** Timers that only fire when the test says so. */
export class FakeTimers implements Timers {
  private next = 1;
  pending = new Map<number, { fn: () => void; ms: number }>();
  set(fn: () => void, ms: number): unknown {
    const id = this.next++;
    this.pending.set(id, { fn, ms });
    return id;
  }
  clear(h: unknown): void {
    this.pending.delete(h as number);
  }
  /** Fire every pending timer (a wait running out). */
  fireAll(): number {
    const all = [...this.pending.values()];
    this.pending.clear();
    for (const t of all) t.fn();
    return all.length;
  }
}

export function must(r: ActionResult): Extract<ActionResult, { ok: true }> {
  if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  return r;
}

export interface Member {
  id: string;
  name: string;
}

export const THREE: Member[] = [
  { id: "m1", name: "Mike" },
  { id: "m2", name: "Ana" },
  { id: "m3", name: "Bo" },
];

export class TestParty implements DirectorLink {
  readonly partyId = "p1";
  state: BoardState;
  director: Director;
  timers = new FakeTimers();
  gamesRoot: string;
  /** Every accepted action, in order, by who ran it. */
  log: { by: "director" | "member"; action: string; input: unknown }[] = [];
  /** Actions the Board refused. */
  refused: { action: string; code: string }[] = [];
  private pending = 0;

  constructor(members: Member[] = THREE, opts: { model?: DirectorModel; mode?: "everyone" | "leader" | "inspire"; leaderId?: string; director?: Partial<DirectorOptions> } = {}) {
    let s = must(board.createBoard({ partyId: this.partyId, host: members[0], budgetUsd: 5 })).state;
    for (const m of members.slice(1)) s = must(board.join(s, m)).state;
    if (opts.mode && opts.mode !== "everyone") s = must(board.setMode(s, { actorId: members[0].id, mode: opts.mode, leaderId: opts.leaderId })).state;
    this.state = s;
    this.gamesRoot = mkdtempSync(join(tmpdir(), "bp-director-"));
    this.director = new Director({ link: this, gamesRoot: this.gamesRoot, model: opts.model, timers: this.timers, ...opts.director });
  }

  // ---------------------------------------------------------------- DirectorLink

  board(): BoardState {
    return structuredClone(this.state);
  }

  act(action: string, input: unknown): ActionResult {
    return this.run("director", action, input);
  }

  // ---------------------------------------------------------------- members

  private run(by: "director" | "member", action: string, input: unknown): ActionResult {
    const fn = ACTIONS[action];
    if (!fn) throw new Error(`unknown action ${action}`);
    const r = fn(this.state, input);
    if (!r.ok) {
      this.refused.push({ action, code: r.error.code });
      return r;
    }
    this.log.push({ by, action, input });
    this.state = r.state;
    this.dispatch(r.events);
    return r;
  }

  /** Events go to the Director after the current call, like the server's broadcast. */
  private dispatch(events: BoardEvent[]): void {
    if (!events.length) return;
    this.pending++;
    setImmediate(() => {
      void this.director.onBoardEvents(events).finally(() => this.pending--);
    });
  }

  member(action: string, input: unknown): ActionResult {
    return this.run("member", action, input);
  }

  /** A client message (start-phase, set-mode, vote) through the real Board. */
  client(memberId: string, msg: Record<string, unknown>): ActionResult {
    const r = board.applyClientMessage(this.state, memberId, { v: 1, ...msg });
    if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
    this.log.push({ by: "member", action: "client", input: msg });
    this.state = r.state;
    this.dispatch(r.events);
    return r;
  }

  async startIdeate(): Promise<void> {
    this.client(this.state.party.hostId, { type: "start-phase", phase: "ideate" });
    await this.settle();
  }

  async pitch(memberId: string, title: string, oneLine: string, kind: "pitch" | "idea" | "objection" = "pitch", refs: string[] = []): Promise<string> {
    const r = must(this.member("addCard", { authorId: memberId, kind, title, oneLine, refs }));
    await this.settle();
    const e = r.events.find((x) => x.type === "card-added");
    return e && e.type === "card-added" ? e.cardId : "";
  }

  async vote(memberId: string, cardId: string, value: 1 | -1 = 1): Promise<void> {
    must(this.member("vote", { memberId, cardId, value }));
    await this.settle();
  }

  async leave(memberId: string): Promise<void> {
    must(this.member("leave", { memberId }));
    await this.settle();
  }

  async timeout(): Promise<void> {
    this.timers.fireAll();
    await this.settle();
  }

  async settle(): Promise<void> {
    for (let i = 0; i < 200; i++) {
      await new Promise((r) => setImmediate(r));
      await this.director.idle();
      if (this.pending === 0) {
        await new Promise((r) => setImmediate(r));
        if (this.pending === 0) return;
      }
    }
    throw new Error("party did not settle (an event loop between the Director and the Board?)");
  }

  // ---------------------------------------------------------------- reading

  cards(filter: (c: Card) => boolean = () => true): Card[] {
    return this.state.cards.filter(filter);
  }

  byDirector(kind?: Card["kind"]): Card[] {
    return this.cards((c) => c.authorId === "director" && (!kind || c.kind === kind));
  }

  /** Director cards in the open vote. */
  voteCards(): Card[] {
    return this.director.voteIds.map((id) => this.state.cards.find((c) => c.id === id)!);
  }

  statusText(): string {
    return this.state.status.find((s) => s.agent === "director")?.text ?? "";
  }

  /** GameSoul.md parsed back, plus its schema errors (empty when valid). */
  gameSoul(): { md: string; errors: string[]; soul: ReturnType<typeof parseGameSoul> } {
    const r = this.director.result;
    if (!r) throw new Error(`no result; Director stage ${this.director.stage}, error ${this.director.error ?? "none"}`);
    const md = readFileSync(join(r.gameDir, ".buildparty", "GameSoul.md"), "utf8");
    const soul = parseGameSoul(md);
    return { md, soul, errors: validate("gamesoul", soul) };
  }
}
