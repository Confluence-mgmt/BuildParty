/**
 * T-52b bring-your-own-assets routes on the party server.
 *
 * - POST /parties/:id/assets/uploads?game=<slug>&name=<file>&owned=yes
 *     member or host token as Bearer; body: the file's raw bytes
 *     (application/octet-stream), a GLB, PNG or OGG the friend owns. 201
 *     {upload, notice}: stored as class C under assets/uploads/ in the game's
 *     folder; the game is now private only (no gallery, no remix).
 * - GET  /parties/:id/assets/uploads?game=<slug>
 *     member or host token: the game's uploads, privateOnly and the notice.
 *
 * The game must be the party's own (its Board game, or a store game the
 * party worked on). The T-41 guard caps the body (route class `upload`,
 * 21 MB) before a byte is read; a per-member limiter here caps how many
 * bodies one member can send; per-type and per-game sizes are checked by
 * server/assets/uploads.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import express, { type Request, type Response } from "express";
import type { GameStore } from "../../gamestore/src/index.ts";
import { storeUpload, UploadError, uploadsOf } from "../../assets/uploads/index.ts";
import type { Store } from "./db.ts";
import { RateLimiter } from "./ratelimit.ts";

/** Per member: one upload every 5 s, burst 4 [guess: a friend drops a few files at once]. */
export const UPLOAD_RATE = { perSecond: 1 / 5, burst: 4 };
/** Largest body the route takes (the biggest per-type cap, 20 MB GLB, plus slack). */
export const UPLOAD_BODY_BYTES = 21 * 1024 * 1024;

const SLUG = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

export interface UploadDeps {
  store: Store;
  gamesDir: string;
  gameStore?: GameStore;
  /** The party's Board game slug and a member's display name, when the party is known. */
  board: (partyId: string) => { gameSlug?: string; name: (memberId: string) => string | undefined } | undefined;
  rate?: { perSecond: number; burst: number };
}

export function mountUploads(app: express.Application, deps: UploadDeps): void {
  const rate = deps.rate ?? UPLOAD_RATE;
  const limiter = new RateLimiter(rate.perSecond, rate.burst);
  const raw = express.raw({ type: () => true, limit: UPLOAD_BODY_BYTES });

  /** Seat, then the game: both checked before the body is read. */
  const who = (req: Request, res: Response): { partyId: string; memberId: string; host: boolean; game: string; dir: string } | undefined => {
    const partyId = String(req.params.id);
    if (!deps.store.hasParty(partyId)) return void res.status(404).json({ error: "no such party" });
    const h = req.get("authorization") ?? "";
    const token = h.startsWith("Bearer ") ? h.slice(7).trim() : "";
    const seat = deps.store.seatOf(partyId, token);
    if (!seat) return void res.status(403).json({ error: "member token required" });
    const game = String(req.query.game ?? "");
    if (!SLUG.test(game)) return void res.status(400).json({ error: "say which game: ?game=<slug>" });
    const b = deps.board(partyId);
    let ours = b?.gameSlug === game;
    if (!ours && deps.gameStore) {
      try {
        ours = deps.gameStore.exists(game) && (deps.gameStore.meta(game).parties ?? []).includes(partyId);
      } catch {
        ours = false;
      }
    }
    const dir = join(deps.gamesDir, game);
    if (!ours || !existsSync(dir)) return void res.status(404).json({ error: "this party has no such game" });
    return { partyId, memberId: seat.host ? "host" : seat.memberId!, host: !!seat.host, game, dir };
  };

  app.get("/parties/:id/assets/uploads", (req, res) => {
    const w = who(req, res);
    if (!w) return;
    res.set("cache-control", "no-store");
    try {
      res.json(uploadsOf(w.dir));
    } catch (e) {
      if (!(e instanceof UploadError)) throw e;
      res.status(409).json({ error: e.message, code: e.code });
    }
  });

  app.post(
    "/parties/:id/assets/uploads",
    (req, res, next) => {
      const w = who(req, res);
      if (!w) return;
      if (!limiter.take(`${w.partyId}:${w.memberId}`)) return void res.status(429).json({ error: "one upload at a time: wait a few seconds" });
      res.locals.who = w;
      next();
    },
    raw,
    (req, res) => {
      const w = res.locals.who as NonNullable<ReturnType<typeof who>>;
      const bytes = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      if (!bytes.length) return void res.status(400).json({ error: "send the file's bytes as the body" });
      const name = String(req.query.name ?? "").slice(0, 200);
      const owned = ["yes", "1", "true"].includes(String(req.query.owned ?? "").toLowerCase());
      const by = (w.host ? deps.board(w.partyId)?.name("host") : deps.board(w.partyId)?.name(w.memberId)) ?? "a friend";
      try {
        const r = storeUpload({ gameDir: w.dir, name: name || "upload", bytes, by, owned });
        res.status(r.reused ? 200 : 201).json({ upload: r.record, notice: r.notice, reused: r.reused });
      } catch (e) {
        if (!(e instanceof UploadError)) throw e;
        const status = e.code === "too-big" ? 413 : e.code === "game-full" ? 507 : 400;
        res.status(status).json({ error: e.message, code: e.code });
      }
    },
  );
}
