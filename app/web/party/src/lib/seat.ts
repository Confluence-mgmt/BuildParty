/** What this tab needs to (re)join a party: kept in localStorage per party. */
export interface Seat {
  name: string;
  inviteToken?: string;
  hostToken?: string;
  /** From the server's welcome: rejoin as the same member (any tab, after a restart). */
  memberToken?: string;
  /** From the welcome too: who we are after a reconnect that sends no new welcome. */
  memberId?: string;
  inviteUrl?: string;
  /** Colyseus reconnection token from the last join, for a reload. */
  reconnectionToken?: string;
  /** UI-6: the landing prompt's pitch, sent once as the host's first buddy message, then dropped. */
  pitch?: string;
}

const key = (partyId: string) => `buildparty.seat.${partyId}`;

export function saveSeat(partyId: string, seat: Seat): void {
  localStorage.setItem(key(partyId), JSON.stringify(seat));
}

export function loadSeat(partyId: string): Seat | undefined {
  const raw = localStorage.getItem(key(partyId));
  if (!raw) return undefined;
  try {
    return JSON.parse(raw) as Seat;
  } catch {
    return undefined;
  }
}
