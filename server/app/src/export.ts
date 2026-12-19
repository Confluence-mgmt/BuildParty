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
 * 404 no such version (only told to the party that made the game; an unknown game is 403), 429 more than 6
 * exports a minute per party, 503 when 2 exports already run (git archive
 * runs off the event loop, but zips sit in memory).
 *
 * T-38: a Roblox game's zip is its Rojo project plus `<id>.rbxl`, built from
 * that version with every Roblox check (header `x-roblox-place`: "included",
 * or why not, e.g. a server without the Roblox tools).
 */
import type { RobloxAdapterOptions } from "../../engines/roblox/adapter.ts";
import type express from "express";
import type { Request, Response } from "express";
import { exportGame, GAME_ID, NotFoundError, VERSION, type ExportOptions, type GameStore } from "../../gamestore/src/index.ts";
import { remixExportGuard } from "../../remix/src/index.ts";
import type { Store } from "./db.ts";
import type { PartyRoom } from "./room.ts";
import { RateLimiter } from "./ratelimit.ts";
import { buildPlace } from "./robloxbuild.ts";
import { join } from "node:path";
import { rmSync } from "node:fs";

export interface ExportDeps {
  store: Store;
  games: GameStore;
  ensureRoom: (partyId: string) => Promise<PartyRoom | undefined>;
  /** Extra rule (T-29 visibility): true lets anyone export that game. */
  allow?: (gameId: string, req: Request) => boolean;
  /** T-29: how recipe files are rewritten for someone allowed only by `allow` (not the party): scrubbed. */
  publicRecipe?: (path: string, body: Buffer) => Buffer;
  perMinute?: number;
  /** T-30: a remix's README marks credit-chain links that are no longer live as "(original removed)". */
  creditLive?: ExportOptions["creditLive"];
  /** Exports running at once on this server (default 2); more get 503. */
  concurrent?: number;
  /** T-38: where a Roblox game's .rbxl is built (default `<store root>/../roblox-builds`; never /tmp: the check's sandbox has its own). */
  robloxWorkRoot?: string;
  /** T-38: options for the Roblox build (tests pass allowUnisolated on runners without user namespaces). */
  robloxOptions?: RobloxAdapterOptions;
}

/** T-38: the engine of a game at a version (its plan.json), godot when it says none. */
function engineAt(games: GameStore, id: string, version: string | undefined): string {
  try {
    const v = version ?? "main";
    if (!games.files(id, v).includes(".buildparty/plan.json")) return "godot";
    const e = JSON.parse(games.read(id, ".buildparty/plan.json", v).toString("utf8"))?.engine;
    return e === "roblox" ? "roblox" : "godot";
  } catch {
    return "godot";
  }
}

/** partyId is set only when the caller proved a seat of the party that made the game (else ""): limits key on it. */
export type DownloadAccess = { ok: true; party: boolean; partyId: string } | { ok: false; error: string };

/**
 * Who may download game `id` (the project here, T-45's desktop builds too):
 * the party that made it (party id plus a host or member token as Bearer), or
 * anyone `allow` lets in (T-29: a public or link game at a published version).
 * Only a party linked to the game learns more than "not allowed" (not even
 * whether it exists).
 */
export async function downloadAccess(d: Pick<ExportDeps, "store" | "games" | "ensureRoom" | "allow">, req: Request, id: string): Promise<DownloadAccess> {
  const partyId = typeof req.query.party === "string" ? req.query.party : "";
  const h = req.get("authorization") ?? "";
  const token = h.startsWith("Bearer ") ? h.slice(7).trim() : "";
  const exists = d.games.exists(id);
  const publicOk = exists && (d.allow?.(id, req) ?? false);
  const member = !!partyId && !!token && d.store.hasParty(partyId) && d.store.isSeat(partyId, token);
  const refused: DownloadAccess = { ok: false, error: "only the party that made this game can download it" };
  if (!publicOk && (!member || !exists)) return refused;
  let party = false;
  if (member && exists) {
    const worked = (d.games.meta(id).parties ?? []).includes(partyId);
    const room = worked ? undefined : await d.ensureRoom(partyId);
    party = worked || (room?.party.state.party.gameSlug === id && !(d.games.meta(id).parties ?? []).length);
  }
  if (!party && !publicOk) return refused;
  return { ok: true, party, partyId: party ? partyId : "" };
}

export function mountExport(app: express.Application, d: ExportDeps): void {
  const limit = new RateLimiter((d.perMinute ?? 6) / 60, d.perMinute ?? 6);
  const maxRunning = d.concurrent ?? 2;
  let running = 0;
  app.get("/games/:id/export", async (req: Request, res: Response) => {
    const id = String(req.params.id);
    const version = req.query.version === undefined ? undefined : String(req.query.version);
    if (!GAME_ID.test(id) || (version !== undefined && version !== "main" && !VERSION.test(version))) return void res.status(400).json({ error: "bad game id or version" });
    const access = await downloadAccess(d, req, id);
    if (!access.ok) return void res.status(403).json({ error: access.error });
    const { party, partyId } = access;
    if (!limit.take(partyId || req.ip || "?")) return void res.status(429).json({ error: "too many downloads, try again in a minute" });
    if (running >= maxRunning) return void res.status(503).json({ error: "the server is busy making other downloads, try again in a minute" });
    running++;
    try {
      // Only the party gets its recipe as written; everyone else gets it scrubbed like the Recipe tab.
      // T-30: a remix's README marks ancestors that are no longer published as "original removed".
      // T-30b guard: a remix's party gets the original's recipe paths scrubbed too (its repo never held more, but belt and braces).
      const scrub = d.publicRecipe ?? (() => Buffer.alloc(0));
      const recipeFile = party ? remixExportGuard(d.games, id, scrub) : scrub;
      // T-38: a Roblox game's zip also holds the .rbxl of that version.
      let place = "";
      const built: string[] = [];
      const extra =
        engineAt(d.games, id, version) === "roblox"
          ? async (project: string) => {
              const b = await buildPlace(project, d.robloxWorkRoot ?? join(d.games.root, "..", "roblox-builds"), { ...d.robloxOptions, name: id });
              if (!b.ok) {
                place = `not built: ${b.detail}`.slice(0, 200);
                return [];
              }
              place = "included";
              built.push(b.file);
              return [{ name: `${id}.rbxl`, path: b.file }];
            }
          : undefined;
      const r = await exportGame(d.games, id, version, { creditLive: d.creditLive, ...(recipeFile ? { recipeFile } : {}), ...(extra ? { extra } : {}) }).finally(() => {
        for (const f of built) rmSync(f, { force: true });
      });
      if (place) res.set("x-roblox-place", place.replace(/[^\x20-\x7e]/g, " "));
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
    } finally {
      running--;
    }
  });
}
