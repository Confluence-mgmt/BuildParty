/**
 * T-26b: the key a party's game server checks world tickets with.
 *
 * A game server runs party-written code, so it must never hold the app's
 * ticket key (with it, code could mint tickets for any party, any use, or sign
 * links). Each party's world instead gets a subkey derived from the ticket key
 * and its party id; the app signs that party's "world" tickets with the same
 * subkey. A leaked subkey opens one party's world seats and nothing else.
 * No dependencies: server/gamehost imports this too.
 */
import { createHmac } from "node:crypto";

export const WORLD_KEY_LABEL = "bp-world-key-v1";

export function worldTicketKey(ticketKey: Buffer, partyId: string): Buffer {
  return createHmac("sha256", ticketKey).update(WORLD_KEY_LABEL).update("\0").update(partyId).digest();
}
