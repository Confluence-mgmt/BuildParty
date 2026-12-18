/**
 * Buddy hook (T-10). Each party room has one BuddyGateway. The room calls
 * `onMemberJoined` and `onChat`; the gateway answers through `say`, which the
 * room delivers as a `buddy-say` message to that member's connections only
 * (a buddy talks to its own person). T-12 provides the real gateway (Claude
 * models) and T-15 wires it in; until then the stub below answers.
 */
import type { BoardState, Callout, CalloutRequest, ClientMessage, Session } from "@buildparty/protocol";
import type { ActionResult, BoardEvent } from "@buildparty/board";
import type { ServerActionName } from "./party.ts";

/** What a gateway can do in its party. Given once, before any other call. */
export interface PartyLink {
  readonly partyId: string;
  /** The current Board (a fresh copy each call). */
  board(): BoardState;
  /** Sends `buddy-say` from `memberId`'s buddy to that member; `choices` (UI-2, 2 to 4) become quick-reply chips. */
  say(memberId: string, text: string, choices?: string[]): void;
  /** Runs a Board action as an agent (e.g. addCard for a pitch); accepted ones are saved and broadcast. */
  act(action: ServerActionName, input: unknown): ActionResult;
  /** T-15: a protocol notice to one member's connections, or everyone's (null). */
  notice?(memberId: string | null, level: "info" | "warn" | "error", text: string, code?: string): void;
  /** T-15: the gateway's `session()` changed; the room sends it to everyone. */
  sessionChanged?(): void;
}

export interface BuddyGateway {
  attach(link: PartyLink): void;
  onMemberJoined(memberId: string): void | Promise<void>;
  onChat(memberId: string, text: string): void | Promise<void>;
  say(memberId: string, text: string): void;
  /** Called when the room closes. */
  close?(): void | Promise<void>;
  /**
   * T-15: every accepted Board action's events, members' and agents' own,
   * delivered after the action returns (never inside `act`), in order.
   */
  onBoardEvents?(events: BoardEvent[]): void | Promise<void>;
  /** T-15: true when the gateway handles this client message instead of the Board. */
  routes?(msg: ClientMessage): boolean;
  /** T-15: a routed client message from a member. */
  onClientMessage?(memberId: string, msg: ClientMessage): void | Promise<void>;
  /** T-15: agent state outside the Board, sent on join and on every change. */
  session?(): Session;
  /** T-21: a call-out from a member's call-out sheet (POST /parties/:id/callouts). */
  onCallout?(memberId: string, req: CalloutRequest): Promise<CalloutResult>;
}

/** T-21: what the call-out route answers. */
export type CalloutResult = { ok: true; callout: Callout } | { ok: false; code: string; note: string };

export type BuddyGatewayFactory = (partyId: string) => BuddyGateway;

/** No model: greets once per join and echoes chat. Lets the client and tests run end to end. */
export class StubBuddyGateway implements BuddyGateway {
  private link?: PartyLink;

  attach(link: PartyLink): void {
    this.link = link;
  }

  private buddyOf(memberId: string) {
    return this.link?.board().members.find((m) => m.id === memberId);
  }

  onMemberJoined(memberId: string): void {
    const m = this.buddyOf(memberId);
    if (m) this.say(memberId, `Hi ${m.name}, I'm ${m.buddy.name}. Tell me your game ideas and I'll put them on the Board.`);
  }

  onChat(memberId: string, text: string): void {
    this.say(memberId, `(stub buddy) I heard: ${text.slice(0, 200)}`);
  }

  say(memberId: string, text: string): void {
    this.link?.say(memberId, text);
  }
}

export const stubBuddyFactory: BuddyGatewayFactory = () => new StubBuddyGateway();
