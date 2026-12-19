/**
 * One party's Board plus its event log (T-10), with no networking, so it is
 * unit-testable. Every change goes through a `packages/board` action; accepted
 * actions are appended to the store (action name and input), with a snapshot
 * every N events. `Party.restore` loads the snapshot and replays the events
 * after it through the same pure functions, so restored state is identical.
 */
import { randomBytes } from "node:crypto";
import * as board from "@buildparty/board";
import type { ActionResult } from "@buildparty/board";
import type { BoardState, PartyMode } from "@buildparty/protocol";
import { newToken, type Store } from "./db.ts";

/** Board actions the server, buddies and the Director may run, by name. */
const ACTIONS = {
  join: board.join,
  leave: board.leave,
  addCard: board.addCard,
  vote: board.vote,
  mergeCards: board.mergeCards,
  tally: board.tally,
  setMode: board.setMode,
  startPhase: board.startPhase,
  claimLane: board.claimLane,
  releaseLane: board.releaseLane,
  proposeTasks: board.proposeTasks,
  /** T-21: one call-out task (keeps the plan approved). */
  addTask: board.addTask,
  approvePlan: board.approvePlan,
  /** UI-4 ready-check: "I'm in" and Lock it in. */
  setReady: board.setReady,
  lockPlan: board.lockPlan,
  setTaskStatus: board.setTaskStatus,
  claimPath: board.claimPath,
  releaseClaims: board.releaseClaims,
  pushStatus: board.pushStatus,
  setGameSlug: board.setGameSlug,
  /** UI-3: the Director opens and (on its timer) ends hidden, timed votes. */
  startVote: board.startVote,
  endVote: board.endVote,
  /** A client message from a member: `{actorId, message}`. */
  client: (state: BoardState, input: unknown): ActionResult => {
    const { actorId, message } = (input ?? {}) as { actorId?: unknown; message?: unknown };
    return board.applyClientMessage(state, typeof actorId === "string" ? actorId : "", message);
  },
  /** Logged but changes nothing on the Board (e.g. a playtest note for T-16). */
  note: (state: BoardState): ActionResult => ({ ok: true, state, events: [] }),
} as const satisfies Record<string, (state: BoardState, input: any) => ActionResult>;

export type ServerActionName = keyof typeof ACTIONS;
export const SERVER_ACTIONS = Object.keys(ACTIONS) as ServerActionName[];

export function isServerAction(name: string): name is ServerActionName {
  return Object.hasOwn(ACTIONS, name);
}

/** Random id like `p_k3J9...`: letters and digits only, valid as a protocol Id. */
export function randomId(prefix: string, length = 12): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  const bytes = randomBytes(length);
  let out = "";
  for (const b of bytes) out += alphabet[b % alphabet.length];
  return `${prefix}_${out}`;
}

export interface CreatePartyInput {
  hostName?: string;
  budgetUsd?: number;
  mode?: PartyMode;
  inviteTtlSeconds?: number;
}

export interface CreatedParty {
  party: Party;
  hostToken: string;
  hostMemberId: string;
  inviteToken: string;
  inviteExpiresAt: number | null;
}

export type ApplyOutcome = ActionResult & { before: BoardState };

export class Party {
  private constructor(
    private readonly store: Store,
    readonly id: string,
    private current: BoardState,
    private seq: number,
    private readonly snapshotEvery: number,
    /** Events that failed to replay on restore (logged, never silently changed). */
    readonly replayErrors: { seq: number; action: string; code: string }[] = [],
  ) {}

  static create(store: Store, input: CreatePartyInput, snapshotEvery: number): CreatedParty | { error: board.BoardError } {
    const id = randomId("p");
    const hostMemberId = randomId("m", 10);
    const r = board.createBoard({
      partyId: id,
      host: { id: hostMemberId, name: input.hostName ?? "Host" },
      budgetUsd: input.budgetUsd ?? 20,
      mode: input.mode ?? "everyone",
    });
    if (!r.ok) return { error: r.error };
    // The host is not connected until their client joins.
    const state = structuredClone(r.state);
    state.members[0].connected = false;
    const hostToken = newToken();
    const inviteToken = newToken();
    store.createParty(id, hostToken, state);
    const invite = store.createInvite(id, inviteToken, input.inviteTtlSeconds);
    return {
      party: new Party(store, id, state, 0, snapshotEvery),
      hostToken,
      hostMemberId,
      inviteToken,
      inviteExpiresAt: invite.expiresAt,
    };
  }

  /** Loads a party from storage: snapshot plus replay. Everyone starts disconnected. */
  static restore(store: Store, id: string, snapshotEvery: number): Party | undefined {
    const saved = store.load(id);
    if (!saved) return undefined;
    let state = saved.snapshot;
    const errors: { seq: number; action: string; code: string }[] = [];
    for (const ev of saved.events) {
      const fn = isServerAction(ev.action) ? ACTIONS[ev.action] : undefined;
      const r: ActionResult = fn
        ? fn(state, ev.input as never)
        : { ok: false, error: { code: "unsupported-message", message: `unknown action ${ev.action}` } };
      if (r.ok) state = r.state;
      else errors.push({ seq: ev.seq, action: ev.action, code: r.error.code });
    }
    state = structuredClone(state);
    for (const m of state.members) m.connected = false;
    return new Party(store, id, state, saved.lastSeq, snapshotEvery, errors);
  }

  get state(): BoardState {
    return this.current;
  }

  /** Number of accepted, saved events. */
  get eventSeq(): number {
    return this.seq;
  }

  /**
   * Runs a Board action. Accepted actions that change the Board (or `note`)
   * are saved; `setConnected` is never saved (connections are not history).
   */
  apply(action: ServerActionName, input: unknown): ApplyOutcome {
    const before = this.current;
    const r = ACTIONS[action](before, input as never);
    if (!r.ok) return { ...r, before };
    const changed = r.state !== before || r.events.length > 0 || action === "note";
    if (changed) {
      this.seq += 1;
      const snap = this.seq % this.snapshotEvery === 0 ? r.state : undefined;
      this.store.append(this.id, this.seq, action, input, snap);
      this.current = r.state;
    }
    return { ...r, before };
  }

  /** Marks a member (dis)connected. Not saved: on restore everyone starts disconnected. */
  setConnected(memberId: string, connected: boolean): ApplyOutcome {
    const before = this.current;
    const m = before.members.find((x) => x.id === memberId);
    if (m && m.connected === connected) return { ok: true, state: before, events: [], before };
    const r = board.setConnected(before, { memberId, connected });
    if (r.ok) this.current = r.state;
    return { ...r, before };
  }
}
