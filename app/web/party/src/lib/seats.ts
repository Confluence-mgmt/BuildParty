import type { ClaimSeat } from "../net/account";
import type { Seat } from "./seat";

const PREFIX = "buildparty.seat.";

/** Every party seat this browser holds, as claim proofs (member token first, else the host token). */
export function localSeats(storage: Storage = localStorage): { seats: ClaimSeat[]; names: string[] } {
  const seats: ClaimSeat[] = [];
  const names: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (!key?.startsWith(PREFIX)) continue;
    const partyId = key.slice(PREFIX.length);
    let seat: Seat | undefined;
    try {
      seat = JSON.parse(storage.getItem(key) ?? "") as Seat;
    } catch {
      continue;
    }
    if (seat?.memberToken) seats.push({ partyId, memberToken: seat.memberToken });
    else if (seat?.hostToken) seats.push({ partyId, hostToken: seat.hostToken });
    else continue;
    if (seat.name) names.push(seat.name);
  }
  return { seats, names };
}
