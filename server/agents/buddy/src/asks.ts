// Questions other agents put to one friend through their buddy chat (T-32b):
// the Director asking the host what to do with a friend's lanes, a cost
// estimate waiting for the host's yes. The hub reads each chat line through
// the open asks first; a line no ask takes goes to the buddy as usual.
//
// Also the few party actions a buddy may trigger on another agent's behalf
// (claim an open lane through realize, so the plan's owners stay in step).

export interface ChatAsk {
  id: string;
  memberId: string;
  /** True when the line answered this ask (the buddy then stays quiet about it). */
  hear(text: string): boolean | Promise<boolean>;
}

export interface PartyActions {
  /** Claim a lane for a member (realize's claim when a plan exists). */
  claimLane?(memberId: string, laneId: string): { ok: boolean; error?: { code: string; message: string } };
}

const asks = new Map<string, ChatAsk[]>();
const actions = new Map<string, PartyActions>();

export const chatAsks = {
  /** Opens (or replaces, same id) an ask for one member of a party. */
  open(partyId: string, ask: ChatAsk): void {
    const list = (asks.get(partyId) ?? []).filter((a) => a.id !== ask.id);
    list.push(ask);
    asks.set(partyId, list);
  },
  close(partyId: string, id: string): void {
    const list = (asks.get(partyId) ?? []).filter((a) => a.id !== id);
    if (list.length) asks.set(partyId, list);
    else asks.delete(partyId);
  },
  for(partyId: string, memberId: string): ChatAsk[] {
    return (asks.get(partyId) ?? []).filter((a) => a.memberId === memberId);
  },
  clear(partyId: string): void {
    asks.delete(partyId);
  },
};

export const partyActions = {
  set(partyId: string, a: PartyActions): void {
    actions.set(partyId, { ...actions.get(partyId), ...a });
  },
  get(partyId: string): PartyActions {
    return actions.get(partyId) ?? {};
  },
  clear(partyId: string): void {
    actions.delete(partyId);
  },
};
