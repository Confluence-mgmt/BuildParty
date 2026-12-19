/**
 * UI-8 asset browser routes: the Party Room's "pick a character, then change
 * it" panel over T-52's free library (keyword search only: $0).
 *
 * - GET  /parties/:id/library?q&kind&style&licence&limit&offset
 *        member or host token. 200 {items, total, facets, editAvailable};
 *        503 when this server has no library built.
 * - GET  /parties/:id/library/item?id=<catalog id>
 *        member or host token. 200 {item, colours}: the colours a recolour can
 *        change (2D: main pixel colours, 3D: material base colours).
 * - GET  /library/preview?id=<catalog id>
 *        public (free CC0 / CC-BY library content): the asset's preview, or
 *        the picture itself for a PNG sprite or texture. 404 otherwise.
 * - POST /parties/:id/library/pin {id}
 *        member or host token. "Start from this": an `asset` card on the Board
 *        (UI-3 votes work on it). 201 {cardId}.
 * - POST /parties/:id/library/change {id, change, note?}
 *        member or host token. "Change these things": with a game, a task for
 *        the Asset Scout through the call-out path (the friend's buddy
 *        confirms, then a lane's agent does it, T-21/T-53): 202 {where: "task",
 *        callout}. Before there is a game, an idea card linked to the asset
 *        that the plan reads: 201 {where: "board", cardId}. 400 with a
 *        friendly reason for a bad change (an edit with no image key).
 */
import express, { type Request, type Response } from "express";
import type { CardLink } from "@buildparty/protocol";
import { Catalog } from "../../assets/catalog/catalog.ts";
import { assetColours, browse, browseItem, changeTask, checkChange, defaultCatalogStore, editAvailable, isPicture, parseBrowseQuery, pinLine } from "../../assets/tools/index.ts";
import type { Store } from "./db.ts";
import type { PartyRoom } from "./room.ts";
import { RateLimiter } from "./ratelimit.ts";

/** Per member: pins and change requests, one a second, burst 5 [guess]. */
export const LIBRARY_WRITE_RATE = { perSecond: 1, burst: 5 };
const ID = /^[a-z0-9][a-z0-9._-]{0,63}\/[a-z0-9][a-z0-9._-]{0,127}\/[^\s/]{1,200}$/i;

let shared: Promise<Catalog | undefined> | undefined;

/**
 * The server's library, opened once from BP_ASSET_CATALOG_DIR (or
 * <repo>/data/asset-catalog). Undefined when none has been built: the
 * browser says so and style frames use the router.
 */
export function openLibrary(log: (line: string) => void = () => undefined): Promise<Catalog | undefined> {
  shared ??= Catalog.open(defaultCatalogStore()).catch((e: Error) => {
    log(`asset library: ${e.message}`);
    return undefined;
  });
  return shared;
}

/** Tests: open the library again (another BP_ASSET_CATALOG_DIR). */
export function resetLibrary(): void {
  shared = undefined;
}

export interface LibraryDeps {
  store: Store;
  ensureRoom: (partyId: string) => Promise<PartyRoom | undefined>;
  /** The library (default: openLibrary()). */
  library?: () => Promise<Catalog | undefined>;
  /** Public base URL for the Board card's picture (default: the request's own origin). */
  publicUrl?: string;
  rate?: { perSecond: number; burst: number };
  env?: NodeJS.ProcessEnv;
}

export function previewPath(id: string): string {
  return `/library/preview?id=${encodeURIComponent(id)}`;
}

export function mountLibrary(app: express.Application, deps: LibraryDeps): void {
  const library = deps.library ?? (() => openLibrary());
  const limiter = new RateLimiter((deps.rate ?? LIBRARY_WRITE_RATE).perSecond, (deps.rate ?? LIBRARY_WRITE_RATE).burst);
  const json = express.json({ limit: "8kb" });
  const env = deps.env ?? process.env;

  const seatOf = (req: Request, res: Response): { partyId: string; memberId: string } | undefined => {
    const partyId = String(req.params.id);
    if (!deps.store.hasParty(partyId)) return void res.status(404).json({ error: "no such party" });
    const h = req.get("authorization") ?? "";
    const token = h.startsWith("Bearer ") ? h.slice(7).trim() : "";
    const seat = deps.store.seatOf(partyId, token);
    if (!seat) return void res.status(403).json({ error: "member token required" });
    return { partyId, memberId: seat.host ? "host" : seat.memberId! };
  };
  const open = async (res: Response): Promise<Catalog | undefined> => {
    const cat = await library();
    if (!cat) res.status(503).json({ error: "the free asset library isn't set up on this server yet", code: "no-library" });
    return cat;
  };
  const base = (req: Request) => (deps.publicUrl ?? `${req.protocol}://${req.get("host")}`).replace(/\/+$/, "");
  const free = (cat: Catalog, id: string) => {
    const c = ID.test(id) ? cat.get(id) : undefined;
    return c && (c.licenceClass === "A" || c.licenceClass === "B") ? c : undefined;
  };

  app.get("/parties/:id/library", async (req, res) => {
    if (!seatOf(req, res)) return;
    const cat = await open(res);
    if (!cat) return;
    res.set("cache-control", "no-store").json({ ...browse(cat, parseBrowseQuery(req.query as Record<string, unknown>)), editAvailable: editAvailable(env) });
  });

  app.get("/parties/:id/library/item", async (req, res) => {
    if (!seatOf(req, res)) return;
    const cat = await open(res);
    if (!cat) return;
    const card = free(cat, String(req.query.id ?? ""));
    if (!card) return void res.status(404).json({ error: "no such asset in the free library" });
    const main = ["png", "glb", "gltf"].map((f) => card.files.find((x) => x.format === f && !x.dependency)).find(Boolean);
    let colours: Awaited<ReturnType<typeof assetColours>> = [];
    try {
      if (main) colours = await assetColours(main.path, await cat.bytes(main.key));
    } catch {
      colours = [];
    }
    res.json({ item: browseItem(card), colours, editAvailable: editAvailable(env) });
  });

  app.get("/library/preview", async (req, res) => {
    const cat = await library();
    const card = cat && free(cat, String(req.query.id ?? ""));
    if (!cat || !card) return void res.status(404).end();
    const key = card.preview ?? (isPicture(card) ? card.files.find((f) => f.format === "png" && !f.dependency)?.key : undefined);
    if (!key) return void res.status(404).end();
    try {
      const body = await cat.bytes(key);
      const png = body.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
      const jpg = body[0] === 0xff && body[1] === 0xd8;
      if (!png && !jpg) return void res.status(404).end();
      res
        .set({ "content-type": png ? "image/png" : "image/jpeg", "cache-control": "public, max-age=86400", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'" })
        .send(body);
    } catch {
      res.status(404).end();
    }
  });

  app.post("/parties/:id/library/pin", json, async (req, res) => {
    const who = seatOf(req, res);
    if (!who) return;
    const cat = await open(res);
    if (!cat) return;
    const card = free(cat, String((req.body as { id?: unknown } | undefined)?.id ?? ""));
    if (!card) return void res.status(404).json({ error: "no such asset in the free library" });
    if (!limiter.take(`${who.partyId}:${who.memberId}`)) return void res.status(429).json({ error: "one at a time: wait a moment" });
    const room = await deps.ensureRoom(who.partyId);
    if (!room) return void res.status(404).json({ error: "no such party" });
    const memberId = who.memberId === "host" ? room.party.state.party.hostId : who.memberId;
    const existing = room.party.state.cards.find((c) => c.kind === "asset" && (c.links ?? []).some((l) => l.kind === "asset" && l.value === card.id));
    if (existing) return void res.status(200).json({ cardId: existing.id, already: true });
    const hasPicture = !!card.preview || isPicture(card);
    const links: CardLink[] = [
      { kind: "asset", value: card.id },
      { kind: "url", value: card.pageUrl },
    ];
    const r = room.act("addCard", {
      authorId: memberId,
      kind: "asset",
      title: card.name.slice(0, 200),
      oneLine: pinLine(card),
      links,
      ...(hasPicture ? { imageUrl: `${base(req)}${previewPath(card.id)}` } : {}),
    });
    if (!r.ok) return void res.status(409).json({ error: r.error.message, code: r.error.code });
    const added = r.events.find((e) => e.type === "card-added") as { cardId: string } | undefined;
    res.status(201).json({ cardId: added?.cardId });
  });

  app.post("/parties/:id/library/change", json, async (req, res) => {
    const who = seatOf(req, res);
    if (!who) return;
    const cat = await open(res);
    if (!cat) return;
    const body = (req.body ?? {}) as { id?: unknown; change?: unknown; note?: unknown };
    const id = String(body.id ?? "");
    if (!free(cat, id)) return void res.status(404).json({ error: "no such asset in the free library" });
    const checked = checkChange(cat, id, body.change, env);
    if (!checked.ok) return void res.status(400).json({ error: checked.error, code: "bad-change" });
    if (!limiter.take(`${who.partyId}:${who.memberId}`)) return void res.status(429).json({ error: "one at a time: wait a moment" });
    const room = await deps.ensureRoom(who.partyId);
    if (!room) return void res.status(404).json({ error: "no such party" });
    const memberId = who.memberId === "host" ? room.party.state.party.hostId : who.memberId;
    const note = typeof body.note === "string" ? body.note : undefined;
    const task = changeTask(checked.card, checked.change, checked.to, note);
    // With a game: a task for the Asset Scout, the call-out way (the buddy asks to confirm first).
    if (room.party.state.party.gameSlug) {
      const pending = room.callout(memberId, { text: task.slice(0, 4000), chips: [], label: checked.card.name.slice(0, 200) });
      if (pending) {
        const r = await pending;
        if (r.ok) return void res.status(202).json({ where: "task", callout: r.callout, task });
        return void res.status(409).json({ error: r.note, code: r.code });
      }
    }
    // Before the game exists: an idea card on the asset's card, which the plan reads.
    const pinned = room.party.state.cards.find((c) => c.kind === "asset" && (c.links ?? []).some((l) => l.kind === "asset" && l.value === id));
    const what = checked.change.type === "recolour" ? `Recolour ${checked.card.name}` : checked.change.type === "swap" ? `Swap ${checked.card.name}` : `Edit ${checked.card.name}`;
    const r = room.act("addCard", {
      authorId: memberId,
      kind: "idea",
      title: what.slice(0, 200),
      oneLine: task.slice(0, 280),
      links: [{ kind: "asset", value: id }, ...(checked.to ? [{ kind: "asset" as const, value: checked.to.id }] : []), ...(pinned ? [{ kind: "card" as const, value: pinned.id }] : [])],
    });
    if (!r.ok) return void res.status(409).json({ error: r.error.message, code: r.error.code });
    const added = r.events.find((e) => e.type === "card-added") as { cardId: string } | undefined;
    res.status(201).json({ where: "board", cardId: added?.cardId, task });
  });
}
