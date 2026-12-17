/**
 * T-21 call-out routes on the party server.
 *
 * - POST /parties/:id/callouts   member or host token as Bearer; body: protocol
 *                                CalloutRequest (screenshot as a JPEG or PNG
 *                                data URL, up to ~1 MB). 202 {callout}: the
 *                                caller's buddy now asks to confirm.
 * - GET  /callout-shots/:id/:file the screenshot, for the Board's call-outs list.
 *                                T-32a: members only: a signed link (?exp&sig, made
 *                                in the session message) or a member or host
 *                                token as Bearer; 403 otherwise.
 *
 * Mounted before the server's 16 KB JSON parser (a screenshot is bigger).
 * T-32a: screenshots count against a per-party quota and a per-member upload
 * budget, and a sweep deletes old ones (src/shots.ts).
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import express, { type Request, type Response } from "express";
import { z } from "zod";
import { CalloutRequest } from "@buildparty/protocol";
import type { Store } from "./db.ts";
import type { PartyRoom } from "./room.ts";
import { RateLimiter } from "./ratelimit.ts";
import { shotPath, type ShotKeeper } from "./shots.ts";

/** Per member: one call-out every 3 s, burst 3 [guess]. Each one may cost a Sonnet call. */
export const CALLOUT_RATE = { perSecond: 1 / 3, burst: 3 };

/** Where a party's call-out files live: <data>/callouts/<partyId>/. */
export function calloutDir(gamesDir: string, partyId: string): string {
  return join(gamesDir, "..", "callouts", partyId);
}

export function mountCallouts(
  app: express.Application,
  deps: {
    store: Store;
    gamesDir: string;
    ensureRoom: (partyId: string) => Promise<PartyRoom | undefined>;
    rate?: { perSecond: number; burst: number };
    /** T-32a: quota, upload budget and sweep for screenshots. */
    shots?: ShotKeeper;
  },
): void {
  const { store } = deps;
  const rate = deps.rate ?? CALLOUT_RATE;
  const limiter = new RateLimiter(rate.perSecond, rate.burst);
  // Before the 1.5 MB body is read: only a party's own token gets that far, and
  // even then a looser per-token limit caps how many bodies it can make us parse
  // (the call-out limit itself is taken after parsing, so a bad body costs no call-out).
  const bodies = new RateLimiter(Math.max(rate.perSecond * 3, 1), rate.burst * 2);
  const big = express.json({ limit: "1500kb" });

  const memberOf = (req: Request, res: Response): { partyId: string; memberId: string } | undefined => {
    const partyId = String(req.params.id);
    if (!store.hasParty(partyId)) {
      res.status(404).json({ error: "no such party" });
      return undefined;
    }
    const h = req.get("authorization") ?? "";
    const token = h.startsWith("Bearer ") ? h.slice(7).trim() : "";
    // T-32a: a member token or the host token (tickets open /play only).
    const seat = store.seatOf(partyId, token);
    const memberId = seat ? (seat.host ? "host" : seat.memberId) : undefined;
    if (!memberId) {
      res.status(403).json({ error: "member token required" });
      return undefined;
    }
    return { partyId, memberId };
  };

  const authFirst = (req: Request, res: Response, next: express.NextFunction): void => {
    const who = memberOf(req, res);
    if (!who) return;
    if (!bodies.take(`${who.partyId}:${who.memberId}`)) return void res.status(429).json({ error: "too many call-outs: wait a moment" });
    res.locals.who = who;
    next();
  };

  app.post("/parties/:id/callouts", authFirst, big, async (req, res) => {
    const who = res.locals.who as { partyId: string; memberId: string };
    const room = await deps.ensureRoom(who.partyId);
    if (!room) return void res.status(404).json({ error: "no such party" });
    const memberId = who.memberId === "host" ? room.party.state.party.hostId : who.memberId;
    const body = CalloutRequest.safeParse(req.body ?? {});
    if (!body.success) return void res.status(400).json({ error: z.prettifyError(body.error) });
    if (!limiter.take(`${who.partyId}:${memberId}`)) return void res.status(429).json({ error: "one call-out at a time: wait a moment" });
    if (body.data.screenshot && deps.shots) {
      // Decoded size of the base64 data URL (close enough for a budget).
      const bytes = Math.ceil(((body.data.screenshot.length - body.data.screenshot.indexOf(",") - 1) * 3) / 4);
      if (!deps.shots.takeUpload(who.partyId, memberId, bytes)) {
        return void res.status(429).json({ error: "too many screenshots lately: wait a few minutes", code: "upload-limit" });
      }
      if (!deps.shots.makeRoom(who.partyId, bytes)) {
        return void res.status(507).json({ error: "this party's screenshot space is full until some call-outs are resolved", code: "shots-full" });
      }
    }
    const pending = room.callout(memberId, body.data);
    if (!pending) return void res.status(503).json({ error: "call-outs need the party's agents (they are off on this server)" });
    const r = await pending;
    if (!r.ok) {
      const status = r.code === "unknown-member" ? 403 : r.code === "bad-screenshot" ? 400 : 409;
      return void res.status(status).json({ error: r.note, code: r.code });
    }
    res.status(202).json({ callout: r.callout });
  });

  app.get("/callout-shots/:id/:file", (req, res) => {
    const partyId = String(req.params.id);
    const file = String(req.params.file);
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(partyId) || !/^co_[A-Za-z0-9]{1,60}\.(jpg|png)$/.test(file)) return void res.status(404).end();
    // T-32a: members only (signed link, or their member or host token).
    const h = req.get("authorization") ?? "";
    const token = h.startsWith("Bearer ") ? h.slice(7).trim() : "";
    const signed = store.tickets.checkPath(shotPath(partyId, file), req.query.exp, req.query.sig);
    if (!signed && !store.isSeat(partyId, token)) return void res.status(403).json({ error: "members of this party only" });
    const path = join(calloutDir(deps.gamesDir, partyId), "shots", file);
    if (!existsSync(path)) return void res.status(404).end();
    res.sendFile(path, { headers: { "cache-control": "private, max-age=3600", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" } });
  });
}
