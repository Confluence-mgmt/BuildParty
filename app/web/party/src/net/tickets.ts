import { partyServerUrl } from "./config";

/** T-24e: a fresh two-minute world ticket for this tab's seat (POST /parties/:id/ticket, member or host token). */
export function httpWorldTicket(partyId: string, token: string, base = partyServerUrl()): () => Promise<string> {
  return async () => {
    const res = await fetch(`${base}/parties/${encodeURIComponent(partyId)}/ticket`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: "{}",
      cache: "no-store",
    });
    const body = (await res.json().catch(() => ({}))) as { ticket?: string; error?: string };
    if (!res.ok || typeof body.ticket !== "string") throw new Error(body.error ?? `${res.status} ${res.statusText}`);
    return body.ticket;
  };
}
