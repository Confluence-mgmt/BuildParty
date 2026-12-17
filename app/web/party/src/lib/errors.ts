/** T-43: every friendly error page the app shows; each has one next step. */
export type ErrorKind = "not-found" | "invite-expired" | "party-full" | "game-hidden" | "server-busy";
export const ERROR_KINDS: ErrorKind[] = ["not-found", "invite-expired", "party-full", "game-hidden", "server-busy"];

/** An HTTP error that keeps its status, so pages can pick the right error page. */
export class HttpError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** Busy server: rate limited, overloaded, or not reachable at all (fetch threw). */
export function isBusy(e: unknown): boolean {
  const status = (e as { status?: number } | undefined)?.status;
  if (status === 429 || status === 502 || status === 503 || status === 504) return true;
  return e instanceof TypeError; // fetch() rejects with a TypeError when the server can't be reached
}

/** Which page an invite failure gets (GET /invite/:token: 404 unknown, 410 revoked or expired). */
export function inviteErrorKind(e: unknown): ErrorKind {
  if (isBusy(e)) return "server-busy";
  const msg = e instanceof Error ? e.message : String(e);
  if (/full/i.test(msg)) return "party-full";
  return "invite-expired";
}

/** A lobby connection that failed because the party is full (the room says "party is full (6 people)"). */
export function isPartyFull(reason: string | undefined): boolean {
  return !!reason && /party is full|party-full/i.test(reason);
}
