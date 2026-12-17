/**
 * T-28: download a game as a Godot project.
 *
 *   GET /games/:id/export?version=<tag>&party=<partyId>
 *   Authorization: Bearer <host or member token of that party>
 *
 * 200 application/zip (server/gamestore exportGame: the project at that tag,
 * README with kit, credits and licenses, the recipe; no .buildparty secrets).
 * Allowed for the party that made the game (or works on it now). Public and
 * friends-only games (T-29) add their own rule through `allow`.
 * No version = the latest commit. 400 bad id or version, 403 not allowed,
 * 404 no such game or version, 429 more than 6 exports a minute per party.
 */
import type express from "express";
import type { Request, Response } from "express";
import { exportGame, GAME_ID, NotFoundError, VERSION, type GameStore } from "../../gamestore/src/index.ts";
import type { Store } from "./db.ts";
import type { PartyRoom } from "./room.ts";
import { RateLimiter } from "./ratelimit.ts";

export interface ExportDeps {
  store: Store;
  games: GameStore;
  ensureRoom: (partyId: string) => Promise<PartyRoom | undefined>;
  /** Extra rule (T-29 visibility): true lets anyone export that game. */
  allow?: (gameId: string, req: Request) => boolean;
  perMinute?: number;
}

export function mountExport(app: express.Application, d: ExportDeps): void {
  const limit = new RateLimiter((d.perMinute ?? 6) / 60, d.perMinute ?? 6);
  app.get("/games/:id/export", async (req: Request, res: Response) => {
    const id = String(req.params.id);
    const version = req.query.version === undefined ? undefined : String(req.query.version);
    if (!GAME_ID.test(id) || (version !== undefined && version !== "main" && !VERSION.test(version))) return void res.status(400).json({ error: "bad game id or version" });
    if (!d.games.exists(id)) return void res.status(404).json({ error: "no such game" });
    const partyId = typeof req.query.party === "string" ? req.query.party : "";
    const h = req.get("authorization") ?? "";
    const token = h.startsWith("Bearer ") ? h.slice(7).trim() : "";
    let ok = d.allow?.(id, req) ?? false;
    if (!ok && partyId && token && d.store.hasParty(partyId) && (d.store.isHostToken(partyId, token) || d.store.memberForToken(partyId, token) !== undefined)) {
      const worked = (d.games.meta(id).parties ?? []).includes(partyId);
      const room = worked ? undefined : await d.ensureRoom(partyId);
      ok = worked || room?.party.state.party.gameSlug === id;
    }
    if (!ok) return void res.status(403).json({ error: "only the party that made this game can download it" });
    if (!limit.take(partyId || req.ip || "?")) return void res.status(429).json({ error: "too many downloads, try again in a minute" });
    try {
      const r = exportGame(d.games, id, version);
      res.set({
        "content-type": "application/zip",
        "content-disposition": `attachment; filename="${r.filename}"`,
        "cache-control": "no-store",
        "x-game-commit": r.commit,
      });
      res.status(200).end(r.zip);
    } catch (e) {
      if (e instanceof NotFoundError) return void res.status(404).json({ error: (e as Error).message });
      if (/bad version/.test((e as Error).message)) return void res.status(400).json({ error: "bad version" });
      res.status(500).json({ error: "export failed" });
    }
  });
}
