/**
 * HTTP routes for "Continue a world" (T-24). Mount on the party server:
 *
 *   app.use(worldsRouter({ store: worlds, auth, launcher }));
 *
 * Every route needs `Authorization: Bearer <member or host token>` of that
 * party (auth adapter: server/app's Store has isHostToken and memberForToken).
 *
 * - GET  /parties/:id/worlds                          {worlds: WorldSummary[]}, last played first
 * - GET  /parties/:id/worlds/:worldId/saves           {saves: [...]}, newest first (the backups)
 * - GET  /parties/:id/worlds/:worldId/thumbnail.png   the last screenshot, 404 if none
 * - PUT  /parties/:id/worlds/:worldId/thumbnail       body: image/png, at most 512 KiB
 * - POST /parties/:id/worlds/:worldId/continue        start the game server on the latest save
 *                                                     (503 until a launcher is wired: T-22)
 * - POST /parties/:id/worlds/:worldId/restore         host only, {saveId}: that save becomes the latest;
 *                                                     the launcher restarts a running world on it
 */
import express, { type Request, type Response, type Router } from "express";
import { MAX_THUMBNAIL_BYTES, NotHostError, type SaveRow, type WorldRow, type WorldStore } from "./store.ts";
import { existsSync } from "node:fs";

export interface WorldsAuth {
  isHost(partyId: string, token: string): boolean;
  isMember(partyId: string, token: string): boolean;
}

/** Starts (or restarts) the party's game server on a world; T-22's GameHost. */
export type WorldLauncher = (world: WorldRow, opts: { restart: boolean }) => Promise<{ url?: string; status?: string }>;

function publicSave(s: SaveRow) {
  return {
    saveId: s.id,
    savedAt: s.savedAt,
    gameVersion: s.gameVersion,
    stateVersion: s.stateVersion,
    reason: s.reason,
    restoredFrom: s.restoredFrom,
    bytes: s.bytes,
  };
}

export function worldsRouter(opts: { store: WorldStore; auth: WorldsAuth; launcher?: WorldLauncher }): Router {
  const { store, auth } = opts;
  const r = express.Router();
  const bearer = (req: Request) => {
    const h = req.get("authorization") ?? "";
    return h.startsWith("Bearer ") ? h.slice(7).trim() : "";
  };
  /** Party member (or host) check; returns {partyId, host} or answers 401/403. */
  const who = (req: Request, res: Response): { partyId: string; host: boolean } | undefined => {
    const partyId = String(req.params.id);
    const token = bearer(req);
    if (!token) return void res.status(401).json({ error: "token required" });
    const host = auth.isHost(partyId, token);
    if (!host && !auth.isMember(partyId, token)) return void res.status(403).json({ error: "not a member of this party" });
    return { partyId, host };
  };
  const worldOf = (req: Request, res: Response, partyId: string): WorldRow | undefined => {
    const worldId = String(req.params.worldId);
    const w = /^w_[0-9a-f]{16}$/.test(worldId) ? store.getWorld(worldId) : undefined;
    if (!w || w.partyId !== partyId) return void res.status(404).json({ error: "no such world" });
    return w;
  };

  r.get("/parties/:id/worlds", (req, res) => {
    const u = who(req, res);
    if (!u) return;
    res.json({ worlds: store.listWorlds(u.partyId) });
  });

  r.get("/parties/:id/worlds/:worldId/saves", (req, res) => {
    const u = who(req, res);
    const w = u && worldOf(req, res, u.partyId);
    if (!w) return;
    res.json({ saves: store.saves(w.id).map(publicSave), canRestore: u.host });
  });

  r.get("/parties/:id/worlds/:worldId/thumbnail.png", (req, res) => {
    const u = who(req, res);
    const w = u && worldOf(req, res, u.partyId);
    if (!w) return;
    const path = store.thumbnailPath(w.id);
    if (!w.hasThumbnail || !existsSync(path)) return void res.status(404).json({ error: "no thumbnail yet" });
    res.type("png").sendFile(path, { dotfiles: "allow" });
  });

  r.put("/parties/:id/worlds/:worldId/thumbnail", express.raw({ type: "image/png", limit: MAX_THUMBNAIL_BYTES }), (req, res) => {
    const u = who(req, res);
    const w = u && worldOf(req, res, u.partyId);
    if (!w) return;
    if (!Buffer.isBuffer(req.body)) return void res.status(415).json({ error: "send image/png" });
    try {
      store.setThumbnail(w.id, req.body);
    } catch (e) {
      return void res.status(400).json({ error: (e as Error).message });
    }
    res.status(204).end();
  });

  r.post("/parties/:id/worlds/:worldId/continue", async (req, res) => {
    const u = who(req, res);
    const w = u && worldOf(req, res, u.partyId);
    if (!w) return;
    if (!opts.launcher) return void res.status(503).json({ error: "game servers are not running here yet" });
    try {
      const started = await opts.launcher(w, { restart: false });
      res.json({ worldId: w.id, gameSlug: w.gameSlug, ...started });
    } catch (e) {
      res.status(502).json({ error: (e as Error).message });
    }
  });

  r.post("/parties/:id/worlds/:worldId/restore", express.json({ limit: "1kb" }), async (req, res) => {
    const u = who(req, res);
    const w = u && worldOf(req, res, u.partyId);
    if (!w) return;
    const saveId = typeof req.body?.saveId === "string" ? req.body.saveId : "";
    if (!/^s_[0-9a-f]{16}$/.test(saveId)) return void res.status(400).json({ error: "saveId required" });
    let row: SaveRow;
    try {
      row = store.restore(w.id, saveId, { isHost: u.host });
    } catch (e) {
      if (e instanceof NotHostError) return void res.status(403).json({ error: e.message });
      return void res.status(404).json({ error: (e as Error).message });
    }
    // A running world switches to the restored save by restarting its server.
    let restarted = false;
    if (opts.launcher) {
      try {
        await opts.launcher(w, { restart: true });
        restarted = true;
      } catch {
        restarted = false;
      }
    }
    res.json({ save: publicSave(row), restarted });
  });

  return r;
}
