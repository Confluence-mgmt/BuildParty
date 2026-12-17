/**
 * T-30: remix a published game into a new party.
 *
 *   GET  /games/:id/remix-info     200 {gameId, version, title, pitch, authors, chain, remixCount, remixes,
 *                                  blockers, blocked?, hasWorld}; 404 when the game isn't published
 *                                  (public only, decision 0030)
 *   POST /games/:id/remix          {hostName?, mode?, budgetUsd?, start?: "fresh" | "world", version?}
 *                                  201 = POST /parties' answer plus {gameId, remixOf, worldSave?};
 *                                  404 not published, 400 a version that isn't the published one,
 *                                  409 {code: "license", blockers} when an asset forbids derivatives,
 *                                  409 {code: "no-world"} for "world" when the original has no save,
 *                                  429 same limit as POST /parties
 *   GET  /parties/:id/remix        the party's remix (the lobby banner): {gameId, original, chain};
 *                                  404 when the party isn't remixing
 *
 * Login or guest: no account needed, like starting any party. The new game is
 * a GameStore repo made from one scrubbed snapshot of the published version
 * (server/remix, T-30b: no history, only what the public export holds),
 * linked to the party (its gameSlug), so the Director opens ideate from the
 * original. "Start from their world" copies only the save frozen with the
 * published version (`hasWorld` false = start fresh only).
 */
import type express from "express";
import type { Request, Response } from "express";
import { z } from "zod";
import { PartyMode } from "@buildparty/protocol";
import { GAME_ID, type GameStore } from "../../gamestore/src/index.ts";
import { copyWorld, createRemix, creditChain, discardRemix, hasPublishedWorld, publishedWorld, PublishedWorlds, remixable, remixInfo, RemixError, type PublishedLookup, type WorldsLike } from "../../remix/src/index.ts";
import type { Store } from "./db.ts";
import type { PartyRoom } from "./room.ts";

export interface RemixDeps {
  store: Store;
  games: GameStore;
  /** Is a game published, at which version: the gallery's live published version (T-29). */
  published: PublishedLookup;
  /** T-24 world saves, for "start from their world" (only the save frozen with the published version, T-30b). */
  worlds?: WorldsLike;
  ensureRoom: (partyId: string) => Promise<PartyRoom | undefined>;
  /** Takes one slot of POST /parties' per-IP limit; false = over the limit. Called before anything is made. */
  allowCreate: (req: Request) => boolean;
  /** Makes a party the way POST /parties does (the limit is already taken); returns its JSON answer, or an HTTP error. */
  newParty: (req: Request, body: { hostName?: string; mode?: PartyMode; budgetUsd?: number }) => Promise<{ status: number; json: Record<string, unknown> }>;
}

const RemixBody = z
  .object({
    hostName: z.string().trim().min(1).max(200).optional(),
    budgetUsd: z.number().nonnegative().max(10_000).optional(),
    mode: PartyMode.optional(),
    start: z.enum(["fresh", "world"]).optional(),
    version: z.string().trim().min(1).max(64).optional(),
  })
  .strict();

const httpOf: Record<RemixError["code"], number> = { "not-found": 404, "not-published": 404, "bad-version": 400, license: 409, "no-world": 409 };

function sendError(res: Response, e: unknown): void {
  if (e instanceof RemixError) {
    // An unknown game and an unpublished one look the same from outside.
    const code = e.code === "not-found" ? "not-published" : e.code;
    res.status(httpOf[e.code]).json({ error: e.code === "not-found" ? "this game isn't published" : e.message, code, ...(e.blockers.length ? { blockers: e.blockers } : {}) });
    return;
  }
  throw e;
}

export function mountRemix(app: express.Application, d: RemixDeps): void {
  const idOk = (id: string) => GAME_ID.test(id);
  const snaps = new PublishedWorlds(d.games.root);
  const hasWorld = (id: string) => !!d.worlds && hasPublishedWorld(d.worlds, d.games, snaps, d.published, id);

  app.get("/games/:id/remix-info", (req, res) => {
    const id = String(req.params.id);
    if (!idOk(id)) return void res.status(404).json({ error: "this game isn't published", code: "not-published" });
    try {
      res.json({ ...remixInfo(d.games, id, d.published), hasWorld: hasWorld(id) });
    } catch (e) {
      sendError(res, e);
    }
  });

  app.post("/games/:id/remix", async (req, res) => {
    const id = String(req.params.id);
    if (!idOk(id)) return void res.status(404).json({ error: "this game isn't published", code: "not-published" });
    const body = RemixBody.safeParse(req.body ?? {});
    if (!body.success) return void res.status(400).json({ error: z.prettifyError(body.error) });
    const { start = "fresh", version, ...party } = body.data;
    // Not remixable answers 404 before anything else, so the world check can't tell a private game has saves.
    if (!d.games.exists(id) || !remixable(d.published(id))) return void res.status(404).json({ error: "this game isn't published", code: "not-published" });
    if (start === "world" && !hasWorld(id)) return void res.status(409).json({ error: "this game has no saved world yet; start fresh instead", code: "no-world" });
    // The same per-IP limit as POST /parties, taken before a game repo is made.
    if (!d.allowCreate(req)) return void res.status(429).json({ error: "too many parties, try again in a minute" });
    let remix: { gameId: string };
    try {
      // Checks publication, version and licenses before anything is made.
      remix = createRemix(d.games, d.published, { gameId: id, version });
    } catch (e) {
      return sendError(res, e);
    }
    let made: { status: number; json: Record<string, unknown> };
    try {
      made = await d.newParty(req, party);
    } catch (e) {
      made = { status: 500, json: { error: (e as Error).message } };
    }
    if (made.status !== 201) {
      discardRemix(d.games, remix.gameId);
      return void res.status(made.status).json(made.json);
    }
    const partyId = String(made.json.partyId);
    const room = await d.ensureRoom(partyId);
    const set = room?.act("setGameSlug", { slug: remix.gameId });
    if (!set?.ok) {
      discardRemix(d.games, remix.gameId);
      return void res.status(500).json({ error: `could not link the remix to party ${partyId}; that party was made but has no game`, partyId });
    }
    d.games.addParty(remix.gameId, partyId);
    let worldSave: string | undefined;
    let worldError: string | undefined;
    if (start === "world" && d.worlds) {
      try {
        worldSave = copyWorld(d.worlds, d.games, snaps, d.published, { gameId: id }, { partyId, gameId: remix.gameId });
      } catch (e) {
        worldError = (e as Error).message;
      }
      // Checked above, but the save may have gone meanwhile: the party starts fresh and the answer says so.
      if (!worldSave) worldError ??= "their world is gone; the remix starts fresh";
    }
    const r = d.games.meta(remix.gameId).remixOf!;
    res.status(201).json({
      ...made.json,
      gameId: remix.gameId,
      remixOf: { gameId: r.gameId, version: r.version, title: r.title, authors: r.authors },
      ...(worldSave ? { worldSave } : {}),
      ...(worldError ? { world: "failed", worldError } : {}),
    });
  });

  app.get("/parties/:id/remix", async (req, res) => {
    const partyId = String(req.params.id);
    if (!d.store.hasParty(partyId)) return void res.status(404).json({ error: "no such party" });
    const room = await d.ensureRoom(partyId);
    const slug = room?.party.state.party.gameSlug;
    if (!slug || !d.games.exists(slug)) return void res.status(404).json({ error: "this party isn't remixing a game" });
    const meta = d.games.meta(slug);
    if (!meta.remixOf) return void res.status(404).json({ error: "this party isn't remixing a game" });
    const chain = creditChain(d.games, slug, d.published);
    res.json({
      gameId: slug,
      // The original as frozen at remix time; its title, link and pitch only while it is still published (it may be taken down).
      original: { ...chain[0], pitch: chain[0]?.status === "ok" ? (meta.remixOf.base?.pitch ?? "") : "" },
      chain,
    });
  });
}

/**
 * T-30b: freezes the published version's world save the moment the gallery
 * publishes a game, so later saves can never stand in for it. Mounted before
 * the gallery's router; runs after a successful publish answer.
 */
export function mountPublishFreeze(app: express.Application, d: { games: GameStore; published: PublishedLookup; worlds: WorldsLike; log?: (msg: string) => void }): void {
  const snaps = new PublishedWorlds(d.games.root);
  app.post("/api/gallery/:slug/publish", (req, res, next) => {
    const slug = String(req.params.slug);
    res.on("finish", () => {
      if (res.statusCode >= 300 || !GAME_ID.test(slug)) return;
      try {
        const pub = d.published(slug);
        if (pub) publishedWorld(d.worlds, d.games, snaps, slug, pub);
      } catch (e) {
        d.log?.(`remix: could not freeze the published world of ${slug}: ${(e as Error).message}`);
      }
    });
    next();
  });
}
