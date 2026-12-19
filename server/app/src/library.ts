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
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { BoardState, Card, CardLink } from "@buildparty/protocol";
import { Catalog } from "../../assets/catalog/catalog.ts";
import { assetColours, browse, importAsset, browseItem, changeTask, checkChange, defaultCatalogStore, editAvailable, isPicture, parseBrowseQuery, pinLine } from "../../assets/tools/index.ts";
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

// ------------------------------------------------------- Start from this -> the first build

/** Most library assets the first build starts from. */
export const START_FROM_MAX = 4;

/**
 * UI-8: the asset cards the party picked to start from. A pinned asset counts
 * when friends voted it up (more up than down), it is not in a vote that is
 * still open (hidden picks are not a decision yet), and a revealed vote it was
 * in did not go to another card. Best score first, at most `max`.
 */
export function wonAssetCards(state: BoardState, max = START_FROM_MAX): Card[] {
  const vote = state.vote;
  const open = new Set(vote?.status === "open" ? vote.options : []);
  const winners = new Set(vote?.status === "revealed" && vote.result?.kind === "winner" ? vote.result.cardIds : []);
  const lost = new Set(vote?.status === "revealed" ? vote.options.filter((id) => !winners.has(id)) : []);
  const score = (c: Card) => Object.values(c.votes).reduce<number>((n, v) => n + v, 0);
  return state.cards
    .filter((c) => c.kind === "asset" && !open.has(c.id) && !lost.has(c.id) && (winners.has(c.id) || score(c) > 0))
    .filter((c) => assetIdOf(c))
    .sort((a, b) => Number(winners.has(b.id)) - Number(winners.has(a.id)) || score(b) - score(a))
    .slice(0, max);
}

/** The catalog id an asset card links to. */
export function assetIdOf(card: Card): string | undefined {
  return (card.links ?? []).find((l) => l.kind === "asset")?.value;
}

export interface StartFrom {
  cardId: string;
  id: string;
  name: string;
  kind: string;
  resPath: string;
  credit: string;
}

/** Where the list of picked assets is written in the game folder (the workers and the judge read it). */
export const START_FROM_FILE = ".buildparty/start-from.md";

/**
 * UI-8: puts the assets the party voted for into the game folder before the
 * first build (T-52 import: files, .import, manifest line, credits), writes
 * `.buildparty/start-from.md`, and adds a "Start from" section to the
 * GameSoul so every worker and the judge build with them. An asset the game's
 * licence rules refuse (or a missing catalog entry) is skipped with a log line.
 */
export async function seedStartFrom(o: { catalog: Catalog; gameDir: string; state: BoardState; log?: (line: string) => void }): Promise<StartFrom[]> {
  const out: StartFrom[] = [];
  for (const card of wonAssetCards(o.state)) {
    const id = assetIdOf(card)!;
    try {
      const r = await importAsset({ catalog: o.catalog, gameDir: o.gameDir, id });
      out.push({ cardId: card.id, id, name: o.catalog.get(id)?.name ?? r.name, kind: r.kind, resPath: r.spriteFrames ? `res://${r.spriteFrames}` : r.resPath, credit: r.credit });
    } catch (e) {
      o.log?.(`start from ${id}: ${(e as Error).message}`);
    }
  }
  if (!out.length) return out;
  const lines = out.map((a) => `- ${a.name} (${a.kind}): ${a.resPath}${a.credit ? ` (credit: ${a.credit})` : ""}`);
  const body = [
    "## Start from",
    "",
    "The party voted for these free library assets. They are already in the game folder: use them for the matching",
    "player, enemy, prop or tile instead of placeholder shapes, and keep their credits.",
    "",
    ...lines,
    "",
  ].join("\n");
  const dir = join(o.gameDir, ".buildparty");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(o.gameDir, START_FROM_FILE), `# Start from these assets (UI-8)\n\n${body.replace(/^## Start from\n\n/, "")}`);
  const soul = join(dir, "GameSoul.md");
  if (existsSync(soul)) {
    const md = readFileSync(soul, "utf8").replace(/\n## Start from\n[\s\S]*?(?=\n## |$)/, "\n");
    writeFileSync(soul, `${md.replace(/\s*$/, "")}\n\n${body}`);
  }
  return out;
}
