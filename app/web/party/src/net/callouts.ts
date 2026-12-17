import type { Callout, CalloutRequest } from "@buildparty/protocol";
import { partyServerUrl } from "./config";

/** T-21: sends a call-out to the party server (POST /parties/:id/callouts) with this tab's member or host token. */
export interface CalloutsApi {
  send(req: CalloutRequest): Promise<Callout>;
}

export function httpCalloutsApi(partyId: string, token: string, base = partyServerUrl()): CalloutsApi {
  return {
    async send(req) {
      const res = await fetch(`${base}/parties/${encodeURIComponent(partyId)}/callouts`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: JSON.stringify(req),
      });
      const body = (await res.json().catch(() => ({}))) as { callout?: Callout; error?: string };
      if (!res.ok || !body.callout) throw new Error(body.error ?? `${res.status} ${res.statusText}`);
      return body.callout;
    },
  };
}
