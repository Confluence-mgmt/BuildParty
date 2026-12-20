/**
 * The gallery on the party server (T-29). Decision 0029.
 *
 * JSON:
 * - GET  /api/gallery?sort=new|plays|remixes&genre=&kit=&level=everyone|teen|mature&q=&offset=
 *        public, live, not hidden games (cards); UI-6: kit family filter, `loved`, `friendsPlayed` (signed in)
 * - GET  /api/gallery/mine                  signed in: games this account hosts, versions, publish state
 * - POST /api/gallery/:slug/publish         host account: {version, title, pitch, tags, visibility, contentLevel, cover}
 *        201 the page view; 422 {issues} when the publish checks fail; 409 no web build for that version
 * - POST /api/gallery/:slug/visibility      host account: {visibility}
 * - POST /api/gallery/:slug/unpublish       host account or admin: 204
 * - GET  /api/gallery/:slug?k=&party=       the game page (visibility checked; 404 when not allowed)
 * - GET  /api/gallery/:slug/recipe?k=       the recipe (same rule)
 * - POST /api/gallery/:slug/play?k=         count a play (once per viewer per day)
 * - POST /api/gallery/:slug/report          T-31's handler, when wired (else 404)
 * Files:
 * - GET  /gallery-files/:slug/:buildKey/:version/<file>          the frozen web build (sandboxed)
 * - GET  /gallery-files/:slug/:buildKey/style-frames/:file       recipe style frames at the published version
 * - GET  /gallery-covers/:slug/:cover.png                        cover image
 * HTML:
 * - GET  /gallery/:slug                     the web app with the game's title, cover and pitch in meta tags (unfurls)
 *
 * Who sees what: public = everyone (listed); link = anyone with ?k= (not
 * listed); private = the game's makers (accounts linked to a party that made
 * it, or a guest presenting that party's token) and admins. Hidden (T-31)
 * and unpublished games: their hosts and admins only.
 */
import { existsSync, readFileSync } from "node:fs";
import { join, posix } from "node:path";
import { createHash } from "node:crypto";
import express, { type Request, type Response } from "express";
import type Database from "better-sqlite3";
import { z } from "zod";
import { checkRepoPath, GAME_ID, isExported, NotFoundError, VERSION, type GameMeta, type GameStore } from "../../gamestore/src/index.ts";
import { stubPublishChecks, type PublishChecks } from "./checks.ts";
import { buildRecipe, engineOf, findKey, funScore, genreOf, isText, lovedScore, nameOf, pitchOf, type PlaytestVersion, type Recipe } from "./recipe.ts";
import { isMultiplayerKit, KIT_FAMILIES, kitFamily, kitOfSoul, type KitFamily } from "./kits.ts";
import { CONTENT_LEVELS, GalleryStore, newKey, SORTS, TakenDownError, VISIBILITIES, type BuildManifest, type ContentLevel, type Published, type Visibility } from "./store.ts";
import { canView, levelFits, PLAY_TICKET_SEGMENT, sameKey, splitPlayTicket, type Access, type Role } from "./access.ts";
import { injectMeta } from "./meta.ts";
import { BUILD_HEADERS } from "./build-headers.ts";
export { BUILD_CSP, BUILD_HEADERS } from "./build-headers.ts";
import { licenceIssues } from "../../safety/src/licence.ts";
import { creditsFromManifest, type CreditsData } from "../../assets/tools/credit-lines.ts";

export interface GalleryAccount {
  id: string;
  displayName: string;
  isAdmin: boolean;
}

export interface GalleryDeps {
  sqlite: Database.Database;
  games: GameStore;
  auth: {
    accountFor(req: Request): GalleryAccount | undefined;
    /** Mutating routes: same-origin JSON, session, CSRF. Sends the error itself. */
    requireAccount(req: Request, res: Response): GalleryAccount | undefined;
    /** Party seats an account holds (T-27 account_members). */
    seatsOf(accountId: string): { partyId: string; memberId: string; role: "host" | "member" }[];
    /** Accounts that host any of these parties (T-31's admin queue). */
    hostAccounts(partyIds: string[]): string[];
  };
  parties: {
    /** True when the token is this party's host or member token. */
    seatToken(partyId: string, token: string): boolean;
    /** Display name of a member of one of these parties. */
    memberName(partyIds: string[], memberId: string): string | undefined;
    /** T-32a: the party a live /play ticket belongs to (signed, not expired, its token not revoked). */
    ticketParty?(ticket: string): string | undefined;
  };
  /** Party builds (T-15/T-16 `<slug>--v<n>/`): copied into the object store at publish when the store has none. */
  playDir: string;
  /** The client's address (behind a trusted proxy, the forwarded one): caps counted plays per address. */
  clientKey?: (req: Request) => string;
  /** T-16 playtest notes per game (`<slug>.json`). */
  playtestsDir?: string;
  /** The built web client (index.html gets the game's meta tags). */
  webDir?: string;
  /** Absolute links in meta tags. Default: the request's own origin. */
  publicUrl?: string;
  /** T-31's checks; default: pass. */
  checks?: PublishChecks;
  /** T-31's report handler (writes the response itself). */
  report?: (req: Request, res: Response, slug: string) => void | Promise<void>;
  /**
   * T-45: "Desktop download" links of a game version (Windows, Linux, macOS
   * unsigned), or undefined when this server makes none or it is not a Godot game.
   */
  desktopLinks?: (slug: string, version: string, linkKey?: string) => { platform: string; label: string; url: string; unsigned: boolean; note?: string }[] | undefined;
  /** T-30: where the Remix button goes. */
  remixUrl?: (slug: string, version: string) => string;
  /** The game's newest screenshot (T-24 world thumbnails), PNG. */
  screenshot?: (gameId: string, partyIds: string[]) => Buffer | undefined;
  /** A new cover through T-25's asset router, PNG. */
  generateCover?: (i: { gameId: string; title: string; pitch: string; styleBible?: string }) => Promise<Buffer>;
  /**
   * T-31b: the viewer's content level (account setting, or a guest's confirmed
   * toggle). Default: everyone, so teen and mature games need an explicit choice.
   */
  viewerLevel?: (req: Request) => ContentLevel;
  /**
   * T-31b: the one logged path for admin actions (T-31's moderate: it acts
   * through `control` and writes the audit row). An admin's unpublish goes here.
   */
  moderate?: (actorId: string, action: "unpublish", slug: string, note?: string) => Promise<void>;
  /** T-31b: a served build no longer matches what was published (the admin is told). */
  alert?: (slug: string, version: string, note: string) => void;
  now?: () => number;
}

export interface CreditLink {
  gameId: string;
  version: string;
  title: string;
  authors: string[];
  status: "ok" | "removed";
  url?: string;
}

/** What T-31 drives (auto-hide, admin actions). */
export interface GalleryControl {
  setHidden(slug: string, hidden: boolean): void;
  /** An admin's takedown: unpublished, and the host can't publish it again until `clearTakedown`. */
  unpublish(slug: string): void;
  clearTakedown(slug: string): void;
  /** `hidden`: out of view for everyone but its owners and admins (hidden, unpublished or taken down). */
  describe(slug: string): { title: string; ownerAccountIds: string[]; hidden: boolean } | undefined;
}

export interface Gallery {
  router: express.Router;
  /** The CSP every user-made build is served with (the party server adds it to /play builds of gallery games). */
  /** Headers for a sandboxed build (CSP sandbox, CORS and CORP for its own fetches). */
  buildHeaders: Readonly<Record<string, string>>;
  store: GalleryStore;
  control: GalleryControl;
  /** T-30 `published(gameId)`: the live published version, for remixing. */
  published(gameId: string): { version: string; title: string; pitch?: string; visibility: Visibility } | undefined;
  /** T-28 export `allow`: the published version of a public game, or of a link game with its key. */
  allowExport(gameId: string, req: Request): boolean;
  /**
   * T-31b: mount at /play; it answers every /play request. A gallery game's
   * /play/<slug>[--v<n>]/ follows `canView`: its makers get the party's folder,
   * other allowed viewers the frozen, verified build of a published version (or
   * a public game's party folder), everyone else 404. Other games: the party folder.
   */
  play: express.RequestHandler;
  /** T-31b: may this request see the game at all (visibility, not level)? Safety's direct report route uses it. */
  viewable(req: Request, slug: string): boolean;
}

const PublishBody = z
  .object({
    version: z.string().trim().min(1).max(64).regex(VERSION),
    title: z.string().trim().min(1).max(80),
    pitch: z.string().trim().min(1).max(160),
    tags: z.array(z.string().trim().min(1).max(24).regex(/^[\p{L}\p{N} '&-]+$/u)).max(8).default([]),
    visibility: z.enum(VISIBILITIES),
    contentLevel: z.enum(CONTENT_LEVELS).default("everyone"),
    cover: z.enum(["screenshot", "generate", "keep"]).default("screenshot"),
  })
  .strict();
const VisibilityBody = z.object({ visibility: z.enum(VISIBILITIES) }).strict();
const PAGE = 24;
/** [guess] Counted plays one address may add to one game per day (a household or a school shares one). */
const PLAYS_PER_ADDRESS = 20;
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const MAX_COVER = 4 * 1024 * 1024;

const TYPES: Record<string, string> = {
  html: "text/html; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  mjs: "text/javascript; charset=utf-8",
  wasm: "application/wasm",
  pck: "application/octet-stream",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  svg: "image/svg+xml",
  ico: "image/x-icon",
  css: "text/css; charset=utf-8",
  json: "application/json",
  webmanifest: "application/manifest+json",
  txt: "text/plain; charset=utf-8",
  wav: "audio/wav",
  ogg: "audio/ogg",
  mp3: "audio/mpeg",
};
const sha256 = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");

/** T-31b: the content hash of a build: every file's SHA-256, in path order. */
export function manifestOf(files: Map<string, Buffer>): BuildManifest {
  const out: Record<string, string> = {};
  for (const f of [...files.keys()].sort()) out[f] = sha256(files.get(f)!);
  return { hash: sha256(JSON.stringify(Object.entries(out))), files: out };
}

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (header ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

export function createGallery(d: GalleryDeps): Gallery {
  const now = d.now ?? (() => Date.now());
  const store = new GalleryStore(d.sqlite, now);
  const checks = d.checks ?? stubPublishChecks;
  const objects = d.games.objects;

  // ------------------------------------------------------------ who is asking

  const meta = (id: string): GameMeta | undefined => {
    try {
      return d.games.exists(id) ? d.games.meta(id) : undefined;
    } catch {
      return undefined;
    }
  };
  const partiesOf = (id: string) => meta(id)?.parties ?? [];

  /** The viewer's strongest tie to the game: admin, owner (hosts a party that made it), maker (any seat in one). */
  const roleOf = (req: Request, id: string): Role | undefined => {
    const parties = partiesOf(id);
    const account = d.auth.accountFor(req);
    if (account) {
      const seats = d.auth.seatsOf(account.id).filter((s) => parties.includes(s.partyId));
      if (seats.some((s) => s.role === "host")) return "owner";
      if (account.isAdmin) return "admin";
      if (seats.length) return "maker";
    }
    // A guest: that party's member or host token (Authorization: Bearer, ?party=).
    const h = req.get("authorization") ?? "";
    const token = h.startsWith("Bearer ") ? h.slice(7).trim() : "";
    const partyId = typeof req.query.party === "string" ? req.query.party : "";
    if (token && partyId && parties.includes(partyId) && d.parties.seatToken(partyId, token)) return "maker";
    return undefined;
  };

  const viewerLevel = (req: Request): ContentLevel => d.viewerLevel?.(req) ?? "everyone";

  /** `canView` for this request (T-31b: the same rule as /play). */
  const access = (req: Request, p: Published | undefined, version?: string, ticket = ""): { access: Access; role?: Role } => {
    if (!p) return { access: { ok: false, why: "not-found" } };
    let role = roleOf(req, p.slug);
    // T-32a: a party member's play link (no account needed).
    if (!role && ticket) {
      const partyId = d.parties.ticketParty?.(ticket);
      if (partyId && partiesOf(p.slug).includes(partyId)) role = "maker";
    }
    const key = typeof req.query.k === "string" ? req.query.k : undefined;
    return { access: canView({ role, key, level: viewerLevel(req) }, p, version), role };
  };

  /** Undefined when this request may not see the game at all (the content level is not checked here). */
  const canSee = (req: Request, p: Published | undefined): { p: Published; role?: Role } | undefined => {
    const a = access(req, p);
    return a.access.ok || a.access.why === "level" ? { p: p!, role: a.role } : undefined;
  };

  /** The game page's answer when the viewer may not see it: 404, or 403 with the level to turn on. */
  const refuse = (res: Response, a: Access, p: Published | undefined): void => {
    if (!a.ok && a.why === "level") {
      return void res.status(403).json({ error: `This game is rated ${p!.contentLevel}. Turn on ${p!.contentLevel} games in your settings to see it.`, contentLevel: p!.contentLevel, gate: "level" });
    }
    res.status(404).json({ error: "no such game" });
  };

  // ------------------------------------------------------------ counters

  let remixCache: { at: number; counts: Map<string, number> } | undefined;
  const remixCounts = (): Map<string, number> => {
    if (remixCache && now() - remixCache.at < 30_000) return remixCache.counts;
    const counts = new Map<string, number>();
    for (const m of d.games.list()) {
      const from = (m as GameMeta & { remixOf?: { gameId: string } }).remixOf?.gameId ?? m.fromTag?.gameId;
      if (from && from !== m.id) counts.set(from, (counts.get(from) ?? 0) + 1);
    }
    remixCache = { at: now(), counts };
    return counts;
  };

  const playtestsOf = (id: string): PlaytestVersion[] => {
    if (!d.playtestsDir) return [];
    const f = join(d.playtestsDir, `${id}.json`);
    if (!existsSync(f)) return [];
    try {
      const h = JSON.parse(readFileSync(f, "utf8")) as { versions?: PlaytestVersion[] };
      return Array.isArray(h.versions) ? h.versions.filter((v) => typeof v.n === "number" && Array.isArray(v.notes)) : [];
    } catch {
      return [];
    }
  };

  // ------------------------------------------------------------ views

  const enc = encodeURIComponent;
  const coverUrl = (p: Published) => (p.cover ? `/gallery-covers/${enc(p.slug)}/${enc(p.cover)}.png` : undefined);
  const playUrl = (p: Published, version = p.version) => `/gallery-files/${enc(p.slug)}/${enc(p.buildKey)}/${enc(version)}/index.html`;
  const pageUrl = (p: Published) => `/gallery/${enc(p.slug)}${p.visibility === "link" ? `?k=${enc(p.linkKey)}` : ""}`;
  const makers = (id: string) => meta(id)?.credits ?? [];

  /** UI-6: the kit the game started from (game store meta, else its GameSoul line). */
  const kitSlug = (p: Published) => {
    const m = meta(p.slug)?.kit?.name;
    if (m && (kitFamily(m) || isMultiplayerKit(m))) return m;
    return kitOfSoul((p.recipe as Recipe | undefined)?.gameSoul) ?? m;
  };
  const card = (p: Published) => {
    const fun = playtestsOf(p.slug);
    const kit = kitSlug(p);
    return {
      slug: p.slug,
      title: p.title,
      pitch: p.pitch,
      genre: p.genre,
      tags: p.tags,
      contentLevel: p.contentLevel,
      coverUrl: coverUrl(p),
      plays: p.plays,
      remixes: remixCounts().get(p.slug) ?? 0,
      fun: funScore(fun),
      // UI-6: "% loved" only from LOVED_MIN_RATINGS fun ratings up; the kit family for filters and shelves.
      ...lovedScore(fun),
      kit: kitFamily(kit, p.genre),
      multiplayer: isMultiplayerKit(kit),
      // T-38: the engine (a Roblox game is a .rbxl download, played in Roblox Studio).
      engine: engineOf((p.recipe as Recipe | undefined)?.gameSoul, (p.recipe as Recipe | undefined) ?? undefined),
      makers: makers(p.slug),
      publishedAt: p.publishedAt,
    };
  };

  /** The credit chain, nearest original first: T-30's remixOf when present, else the fromTag links. */
  const creditChain = (id: string): CreditLink[] => {
    const link = (gameId: string, version: string, title?: string, authors?: string[]): CreditLink => {
      const p = store.get(gameId);
      const live = !!p && p.unpublishedAt === undefined && !p.hidden && !!meta(gameId);
      // A gallery title is shown only for a live public original; else the title frozen at remix time (T-30), else nothing private.
      const open = live && p!.visibility === "public";
      return {
        gameId,
        version,
        title: open ? p!.title : (title ?? "a friends' game"),
        authors: open || title ? (authors ?? meta(gameId)?.credits ?? []) : [],
        status: live ? "ok" : "removed",
        url: open ? `/gallery/${enc(gameId)}` : undefined,
      };
    };
    type Link = { gameId: string; version: string; title?: string; authors?: string[] };
    const m = meta(id) as (GameMeta & { remixOf?: Link & { chain?: Link[] } }) | undefined;
    if (m?.remixOf) return [m.remixOf, ...(m.remixOf.chain ?? [])].slice(0, 20).map((l) => link(l.gameId, l.version, l.title, l.authors));
    const out: CreditLink[] = [];
    const seen = new Set([id]);
    let from = m?.fromTag;
    while (from && !seen.has(from.gameId) && out.length < 20) {
      seen.add(from.gameId);
      out.push(link(from.gameId, from.version));
      from = meta(from.gameId)?.fromTag;
    }
    return out;
  };

  const assetCreditsAt = (id: string, version: string): CreditsData => {
    let manifest: string | undefined;
    try {
      manifest = d.games.read(id, ".buildparty/assets.json", version).toString("utf8");
    } catch {
      manifest = undefined;
    }
    return creditsFromManifest(manifest, meta(id)?.remixOf?.assetCredits ?? []);
  };

  const page = (p: Published, role: Role | undefined) => {
    const owner = role === "owner";
    const k = p.visibility === "link" ? `&k=${enc(p.linkKey)}` : "";
    return {
      ...card(p),
      version: p.version,
      versions: p.versions.map((v) => ({ version: v.version, at: v.at, playUrl: playUrl(p, v.version), current: v.version === p.version })).reverse(),
      playUrl: playUrl(p),
      credits: creditChain(p.slug),
      // T-52b: asset credits of the published version (class B lines required, plus what a remix inherited).
      assetCredits: assetCreditsAt(p.slug, p.version),
      // Private games are downloaded from the party (party tokens), not from the gallery.
      downloadUrl: p.visibility === "private" ? undefined : `/games/${enc(p.slug)}/export?version=${enc(p.version)}${k}`,
      // T-45: desktop builds follow the same rule as the project download.
      desktopDownloads: p.visibility === "private" ? undefined : d.desktopLinks?.(p.slug, p.version, p.visibility === "link" ? p.linkKey : undefined),
      // T-30: only public, live, shown games can be remixed (link and private ids can be guessed; decision 0030).
      remixUrl: p.visibility === "public" && !p.hidden && p.unpublishedAt === undefined ? d.remixUrl?.(p.slug, p.version) : undefined,
      canReport: !!d.report,
      canEdit: owner,
      visibility: owner || role === "admin" ? p.visibility : undefined,
      shareUrl: owner ? pageUrl(p) : undefined,
      hidden: owner || role === "admin" ? p.hidden : undefined,
      unpublished: p.unpublishedAt !== undefined ? true : undefined,
    };
  };

  // ------------------------------------------------------------ publish helpers

  /** Puts the version's web build in the object store (once). The build is frozen from then on. */
  async function freezeBuild(id: string, version: string): Promise<boolean> {
    if (!objects) return false;
    if ((await d.games.buildFiles(id, version)).length) return true;
    const n = /^bp-v(\d+)$/.exec(version)?.[1];
    const candidates = [n ? join(d.playDir, `${id}--v${n}`) : undefined].filter((x): x is string => !!x);
    for (const dir of candidates) {
      if (existsSync(join(dir, "index.html"))) {
        await d.games.saveBuild(id, version, dir);
        return true;
      }
    }
    return false;
  }

  async function hasBuild(id: string, version: string): Promise<boolean> {
    if ((await d.games.buildFiles(id, version)).length) return true;
    const n = /^bp-v(\d+)$/.exec(version)?.[1];
    return !!n && existsSync(join(d.playDir, `${id}--v${n}`, "index.html"));
  }

  const isPng = (b: Buffer | undefined): b is Buffer => !!b && b.length > 8 && b.length <= MAX_COVER && b.subarray(0, 8).equals(PNG);

  /** The newest screenshot (T-24 thumbnails), else the newest style frame at that version. */
  function latestScreenshot(id: string, version: string, snap?: { files: string[]; read: (path: string) => Buffer | undefined }): Buffer | undefined {
    const shot = d.screenshot?.(id, partiesOf(id));
    if (isPng(shot)) return shot;
    const files = snap?.files ?? d.games.files(id, version);
    const frames = files.filter((f) => /^\.buildparty\/style-frames\/[A-Za-z0-9._-]+\.png$/.test(f)).sort();
    for (const f of frames.reverse()) {
      const b = snap ? snap.read(f) : d.games.read(id, f, version);
      if (isPng(b)) return b;
    }
    return undefined;
  }

  const readAt = (id: string, version: string) => (path: string) => {
    try {
      return d.games.read(id, path, version);
    } catch {
      return undefined;
    }
  };

  // ------------------------------------------------------------ frozen builds

  /** Alerts once per game version per process (a tampered build is asked for many times). */
  const alerted = new Set<string>();

  /**
   * One file of a published version's frozen build, checked against the hashes
   * recorded at publish (T-31b). A file that changed, or one that wasn't there,
   * is refused and the admin is alerted. Versions published before T-31b have no
   * hashes and are served as they are.
   */
  async function sendBuild(res: Response, p: Published, version: string, file: string): Promise<void> {
    const v = p.versions.find((x) => x.version === version);
    if (!v) return void res.status(404).end();
    try {
      checkRepoPath(file);
    } catch {
      return void res.status(404).end();
    }
    const body = await d.games.buildFile(p.slug, version, file);
    const want = v.build?.files[file];
    if (v.build && (want === undefined ? body !== undefined : !body || sha256(body) !== want)) {
      const key = `${p.slug}@${version}`;
      if (!alerted.has(key)) {
        alerted.add(key);
        d.alert?.(p.slug, version, `${file} of the published ${version} build does not match what was published`);
      }
      res.set("cache-control", "no-store");
      return void res.status(503).type("text/plain").send("This build failed its integrity check and an admin was told.\n");
    }
    if (!body) return void res.status(404).end();
    const ext = file.split(".").pop()!.toLowerCase();
    res.set({
      "content-type": TYPES[ext] ?? "application/octet-stream",
      ...BUILD_HEADERS,
      "x-content-type-options": "nosniff",
      "cache-control": "public, max-age=300",
    });
    res.end(body);
  }

  /** The party builds, served only by `play` on the path it checked. */
  const partyFiles = express.static(d.playDir, { index: "index.html", dotfiles: "ignore", redirect: false });
  const noGame = (res: Response) => void res.status(404).type("text/plain").send("No game here yet.\n");

  /**
   * /play (mounted by the party server): see Gallery.play. It answers every
   * /play request itself: the path is decoded and normalised first (so /play//x,
   * /play/./x, /play/%2E/x and /play/x%2F/ can't get past the check), and the
   * files come from the folder that was checked, never from a later handler
   * that could read the URL differently (absolute-form request targets).
   */
  const play: express.RequestHandler = (req, res, next) => {
    if (!req.originalUrl.startsWith("/")) return void res.status(400).end();
    let rel: string;
    try {
      rel = decodeURIComponent(req.path);
    } catch {
      return noGame(res);
    }
    if (rel.includes("\0") || rel.includes("\\")) return noGame(res);
    rel = posix.normalize(`/${rel}`).replace(/^\/+/, "");
    if (rel === "" || rel.startsWith("..")) return noGame(res);
    // T-32a: `<folder>/_t/<ticket>/...` is a member's play link; the ticket is checked below.
    const split = splitPlayTicket(rel.split("/"));
    const segments = split.segments;
    const ticket = split.ticket;
    const folder = segments[0]!;
    const q = req.url.indexOf("?");
    const canonical = "/" + segments.map(encodeURIComponent).join("/") + (q >= 0 ? req.url.slice(q) : "");
    if (ticket) res.set("referrer-policy", "no-referrer");
    const serveParty = () => {
      if (segments.length === 1) {
        const t = ticket ? `${PLAY_TICKET_SEGMENT}/${encodeURIComponent(ticket)}/` : "";
        return void res.redirect(302, `${req.baseUrl}/${encodeURIComponent(folder)}/${t}${q >= 0 ? req.url.slice(q) : ""}`);
      }
      req.url = canonical;
      partyFiles(req, res, (err?: unknown) => (err ? next(err) : noGame(res)));
    };
    const m = /^(.*?)(?:--v(\d+))?$/.exec(folder)!;
    const p = store.get(m[1]!);
    // T-26d: every /play response is a sandboxed build (opaque origin), the party's own unpublished ones too.
    res.set(BUILD_HEADERS);
    // Not a gallery game: the party's own build, as before (T-15).
    if (!p) return serveParty();
    // "" = the party's current, unversioned build.
    const version = m[2] ? `bp-v${Number(m[2])}` : "";
    const a = access(req, p, version, ticket);
    if (!a.access.ok) {
      res.set("cache-control", "no-store");
      return void res.status(a.access.why === "level" ? 403 : 404).type("text/plain").send(a.access.why === "level" ? `This game is rated ${p.contentLevel}.\n` : "No game here yet.\n");
    }
    // The party that made it plays its own folder; so does anyone for a public game's builds nobody published.
    if (a.role || !p.versions.some((v) => v.version === version)) return serveParty();
    if (req.method !== "GET" && req.method !== "HEAD") return void res.status(405).end();
    let file = segments.slice(1).join("/");
    if (file === "" || file.endsWith("/")) file += "index.html";
    void sendBuild(res, p, version, file).catch(next);
  };

  // ------------------------------------------------------------ routes

  /** Counted plays per client address per game per day (in memory; a restart only resets the cap). */
  const addressPlays = new Map<string, number>();

  const router = express.Router();
  router.use("/api/gallery", express.json({ limit: "16kb" }));

  router.get("/api/gallery", (req, res) => {
    const sort = SORTS.includes(req.query.sort as never) ? (req.query.sort as (typeof SORTS)[number]) : "new";
    // T-31b: never above the viewer's own level (everyone unless they chose more).
    const asked = CONTENT_LEVELS.includes(req.query.level as never) ? (req.query.level as ContentLevel) : "everyone";
    const own = viewerLevel(req);
    const level = levelFits(asked, own) ? asked : own;
    const genre = typeof req.query.genre === "string" ? req.query.genre.slice(0, 40) : undefined;
    const q = typeof req.query.q === "string" ? req.query.q.slice(0, 80) : undefined;
    const offset = Math.max(0, Math.min(10_000, Number(req.query.offset) || 0));
    // UI-6: the kit filter chips (a family from kits.ts).
    const kit = KIT_FAMILIES.includes(req.query.kit as KitFamily) ? (req.query.kit as KitFamily) : undefined;
    let games: (ReturnType<typeof card> & { friendsPlayed?: number })[] = store.listPublic({ sort, genre: genre || undefined, level, q }).map(card);
    if (kit) games = games.filter((g) => g.kit === kit);
    if (sort === "remixes") games = games.sort((a, b) => b.remixes - a.remixes || b.publishedAt - a.publishedAt);
    // UI-6: "N friends played", for signed-in viewers only (a count, never who).
    const account = d.auth.accountFor(req);
    if (account) {
      const friends = store.friendsPlayed(account.id);
      games = games.map((g) => (friends.get(g.slug) ? { ...g, friendsPlayed: friends.get(g.slug) } : g));
    }
    res.set("cache-control", "no-cache");
    res.json({ games: games.slice(offset, offset + PAGE), total: games.length, offset, genres: store.genres(), sort, level, viewerLevel: own });
  });

  router.get("/api/gallery/mine", async (req, res) => {
    const account = d.auth.accountFor(req);
    if (!account) return void res.status(401).json({ error: "sign in first" });
    const hosted = new Set(d.auth.seatsOf(account.id).filter((s) => s.role === "host").map((s) => s.partyId));
    const out = [];
    for (const m of d.games.list()) {
      if (!(m.parties ?? []).some((p) => hosted.has(p))) continue;
      const versions = [];
      for (const v of d.games.listVersions(m.id).reverse()) versions.push({ ...v, hasBuild: await hasBuild(m.id, v.version) });
      let soul: string | undefined;
      try {
        soul = d.games.read(m.id, ".buildparty/GameSoul.md", versions[0]?.version ?? "main").toString("utf8");
      } catch {
        soul = undefined;
      }
      const p = store.get(m.id);
      out.push({
        gameId: m.id,
        suggested: { title: nameOf(soul) ?? m.id, pitch: pitchOf(soul) ?? "", genre: genreOf(soul) },
        versions,
        published: p
          ? {
              version: p.version,
              title: p.title,
              pitch: p.pitch,
              tags: p.tags,
              visibility: p.visibility,
              contentLevel: p.contentLevel,
              live: p.unpublishedAt === undefined,
              hidden: p.hidden,
              takenDown: p.takenDownAt !== undefined ? true : undefined,
              url: pageUrl(p),
              coverUrl: coverUrl(p),
            }
          : undefined,
      });
    }
    res.json({ games: out, checks: "stub" in checks ? "stub" : "on" });
  });

  /** A host of a party that made the game, signed in, same-origin, with CSRF. */
  const hostOf = (req: Request, res: Response, slug: string): GalleryAccount | undefined => {
    const account = d.auth.requireAccount(req, res);
    if (!account) return undefined;
    if (!GAME_ID.test(slug) || !d.games.exists(slug)) return void res.status(404).json({ error: "no such game" });
    const parties = partiesOf(slug);
    if (!d.auth.seatsOf(account.id).some((s) => s.role === "host" && parties.includes(s.partyId))) {
      return void res.status(403).json({ error: "only a host of the party that made this game can publish it" });
    }
    return account;
  };

  const takenDown = (res: Response) =>
    res.status(403).json({ error: "An admin took this game down, so it can't be published again until an admin restores it.", reason: "taken-down" });

  router.post("/api/gallery/:slug/publish", async (req, res) => {
    const slug = String(req.params.slug);
    const account = hostOf(req, res, slug);
    if (!account) return;
    const body = PublishBody.safeParse(req.body ?? {});
    if (!body.success) return void res.status(400).json({ error: z.prettifyError(body.error) });
    const b = body.data;
    if (store.get(slug)?.takenDownAt !== undefined) return void takenDown(res);
    if (!objects) return void res.status(503).json({ error: "this server has no place to keep builds" });
    let commit: string;
    try {
      commit = d.games.resolve(slug, b.version);
    } catch (e) {
      if (e instanceof NotFoundError) return void res.status(404).json({ error: `this game has no version ${b.version}` });
      throw e;
    }
    if (!(await hasBuild(slug, b.version))) {
      return void res.status(409).json({ error: `version ${b.version} has no web build yet; play-test it first so it gets one` });
    }
    // T-97: one snapshot for every read below (the key scan, licences, the checks): three git
    // processes, not two per file, so a busy server answers in seconds, not a minute.
    const snap = d.games.snapshot(slug, b.version);
    // The version moved while hasBuild ran (a rollback re-tags it): the checked files must be the recorded commit's.
    if (snap.commit !== commit) return void res.status(409).json({ error: `version ${b.version} changed while publishing; try again` });
    const files = snap.files;
    const read = snap.read;
    // Anyone can download a public game's project: a key or private key in its files stops the publish.
    const keyIssues = [];
    for (const f of files.filter(isExported)) {
      const body = read(f);
      if (!body || body.length > 2 * 1024 * 1024 || !isText(body)) continue;
      if (findKey(body.toString("utf8"))) keyIssues.push({ field: f, message: `${f} contains what looks like a secret key. Remove it (and rotate the key) before publishing.` });
      if (keyIssues.length >= 10) break;
    }
    if (keyIssues.length) return void res.status(422).json({ error: "the game's files contain secret keys", issues: keyIssues });
    // T-52b: asset licences, whatever checks are wired (the stub too): private-only (class C) and refused assets never go out.
    const licence = licenceIssues(files, read).map((i) => ({ field: i.field, category: "licence", fix: i.fix, message: `${i.message} ${i.fix}` }));
    if (licence.length) return void res.status(422).json({ error: "the publish checks found something to change", issues: licence });
    // The cover: the newest screenshot by default, a new one through T-25, or the one already published.
    const old = store.get(slug);
    let cover: Buffer | undefined;
    if (b.cover === "generate") {
      if (!d.generateCover) return void res.status(503).json({ error: "cover pictures can't be made on this server" });
      try {
        cover = await d.generateCover({ gameId: slug, title: b.title, pitch: b.pitch, styleBible: read(".buildparty/style-bible.md")?.toString("utf8") });
      } catch (e) {
        return void res.status(502).json({ error: `the cover could not be made: ${(e as Error).message.slice(0, 200)}` });
      }
      if (!isPng(cover)) return void res.status(502).json({ error: "the cover could not be made" });
    } else if (b.cover === "screenshot" || !old?.cover) {
      cover = latestScreenshot(slug, b.version, snap);
    }

    const verdict = await checks.run({
      gameId: slug,
      version: b.version,
      title: b.title,
      pitch: b.pitch,
      tags: b.tags,
      contentLevel: b.contentLevel,
      publisherId: account.id,
      cover,
      files,
      read,
    });
    if (!verdict.pass) return void res.status(422).json({ error: "the publish checks found something to change", issues: verdict.issues });

    // Freeze: the tag is never moved (GameStore), the build is copied once per version.
    if (!(await freezeBuild(slug, b.version))) return void res.status(409).json({ error: `version ${b.version} has no web build yet` });
    // T-31b: the frozen build's content hash, next to the tag that passed the checks; verified when served.
    const built = new Map<string, Buffer>();
    for (const f of await d.games.buildFiles(slug, b.version)) {
      const body = await d.games.buildFile(slug, b.version, f);
      if (body) built.set(f, body);
    }
    const build = manifestOf(built);
    let coverId = b.cover === "keep" ? old?.cover : undefined;
    if (cover) {
      coverId = newKey();
      await objects.put(`games/${slug}/gallery/cover-${coverId}.png`, cover);
    }
    const parties = partiesOf(slug);
    const recipe = buildRecipe({
      store: d.games,
      gameId: slug,
      version: b.version,
      names: (memberId) => d.parties.memberName(parties, memberId),
      playtests: playtestsOf(slug),
    });
    const genre = genreOf(read(".buildparty/GameSoul.md")?.toString("utf8"));
    let p: Published;
    try {
      p = store.publish({
      slug,
      title: b.title,
      pitch: b.pitch,
      tags: b.tags,
      genre,
      visibility: b.visibility,
      contentLevel: verdict.level && CONTENT_LEVELS.indexOf(verdict.level) > CONTENT_LEVELS.indexOf(b.contentLevel) ? verdict.level : b.contentLevel,
      version: b.version,
      commit,
      build,
      cover: coverId,
      recipe,
      publishedBy: account.id,
    });
    } catch (e) {
      // An admin took it down while the checks ran.
      if (e instanceof TakenDownError) return void takenDown(res);
      throw e;
    }
    if (coverId === undefined && old?.cover) store.sqlite.prepare("UPDATE gallery_games SET cover = NULL WHERE slug = ?").run(slug);
    remixCache = undefined;
    res.status(201).json({ game: page(store.get(slug)!, "owner"), url: pageUrl(p), issues: verdict.issues });
  });

  router.post("/api/gallery/:slug/visibility", (req, res) => {
    const slug = String(req.params.slug);
    if (!hostOf(req, res, slug)) return;
    const body = VisibilityBody.safeParse(req.body ?? {});
    if (!body.success) return void res.status(400).json({ error: z.prettifyError(body.error) });
    if (!store.get(slug)) return void res.status(404).json({ error: "not published" });
    store.setVisibility(slug, body.data.visibility);
    res.json({ game: page(store.get(slug)!, "owner") });
  });

  router.post("/api/gallery/:slug/unpublish", async (req, res) => {
    const slug = String(req.params.slug);
    const account = d.auth.requireAccount(req, res);
    if (!account) return;
    const parties = partiesOf(slug);
    const host = d.auth.seatsOf(account.id).some((s) => s.role === "host" && parties.includes(s.partyId));
    if (!host && !account.isAdmin) return void res.status(403).json({ error: "only a host of the party that made this game can unpublish it" });
    if (!store.get(slug)) return void res.status(404).json({ error: "not published" });
    if (host) store.unpublish(slug);
    // T-31b: an admin's unpublish is a takedown, through the one audited path.
    else if (d.moderate) await d.moderate(account.id, "unpublish", slug);
    else return void res.status(503).json({ error: "moderation is not wired on this server" });
    res.status(204).end();
  });

  router.get("/api/gallery/:slug", (req, res) => {
    const p = store.get(String(req.params.slug));
    const a = access(req, p);
    res.set("cache-control", "no-store");
    if (!a.access.ok) return void refuse(res, a.access, p);
    res.json({ game: page(p!, a.role) });
  });

  router.get("/api/gallery/:slug/recipe", (req, res) => {
    const p0 = store.get(String(req.params.slug));
    const a = access(req, p0);
    res.set("cache-control", "no-store");
    if (!a.access.ok) return void refuse(res, a.access, p0);
    const seen = { p: p0! };
    const r = seen.p.recipe as Recipe;
    const base = `/gallery-files/${enc(seen.p.slug)}/${enc(seen.p.buildKey)}/style-frames/`;
    res.set("cache-control", "no-store");
    res.json({ recipe: { ...r, styleFrames: (r.styleFrames ?? []).map((f) => ({ name: f, url: base + enc(f) })) } });
  });

  router.post("/api/gallery/:slug/play", (req, res) => {
    const p0 = store.get(String(req.params.slug));
    const a = access(req, p0);
    if (!a.access.ok) return void refuse(res, a.access, p0);
    const seen = { p: p0! };
    if (!req.is("application/json")) return void res.status(415).json({ error: "send JSON" });
    // Once per viewer per day: the account when signed in, else the viewer cookie; and at most
    // PLAYS_PER_ADDRESS counted plays per address per game per day, so dropping the cookie can't pump the count.
    const account = d.auth.accountFor(req);
    let viewer = parseCookies(req.headers.cookie).bp_viewer ?? "";
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(viewer)) {
      viewer = newKey();
      res.append("set-cookie", `bp_viewer=${viewer}; Path=/; Max-Age=${400 * 24 * 3600}; HttpOnly; SameSite=Lax`);
    }
    const day = new Date(now()).toISOString().slice(0, 10);
    const addrKey = `${d.clientKey?.(req) ?? req.ip ?? "?"}|${seen.p.slug}|${day}`;
    if (addressPlays.size > 100_000) addressPlays.clear();
    const used = addressPlays.get(addrKey) ?? 0;
    const counted = used < PLAYS_PER_ADDRESS && store.countPlay(seen.p.slug, account ? `a:${account.id}` : `v:${viewer}`);
    if (counted) addressPlays.set(addrKey, used + 1);
    res.json({ counted, plays: store.get(seen.p.slug)!.plays });
  });

  router.post("/api/gallery/:slug/report", async (req, res) => {
    const slug = String(req.params.slug);
    if (!d.report || !canSee(req, store.get(slug))) return void res.status(404).json({ error: "no such game" });
    await d.report(req, res, slug);
  });

  // The frozen web build of a published version.
  router.get(/^\/gallery-files\/([^/]+)\/([^/]+)\/([^/]+)\/(.+)$/, async (req, res) => {
    const [slug, key, version, file] = [0, 1, 2, 3].map((i) => decodeURIComponent((req.params as Record<string, string>)[i] ?? ""));
    const p = store.get(slug!);
    // The build key is the capability (a sandboxed build's own requests carry no cookies); hiding,
    // unpublishing or narrowing the visibility replaces it, and hidden or unpublished games serve nothing.
    if (!p || !sameKey(key!, p.buildKey) || p.unpublishedAt !== undefined || p.hidden) return void res.status(404).end();
    if (version === "style-frames") {
      // Recipe style frames, at the published version.
      if (!/^[A-Za-z0-9._-]+\.png$/.test(file!) || file!.startsWith(".")) return void res.status(404).end();
      const b = readAt(slug!, p.version)(`.buildparty/style-frames/${file}`);
      if (!b) return void res.status(404).end();
      res.set({ "content-type": "image/png", "cache-control": "public, max-age=3600", "x-content-type-options": "nosniff" });
      return void res.end(b);
    }
    await sendBuild(res, p, version!, file!);
  });

  router.get("/gallery-covers/:slug/:file", async (req, res) => {
    const slug = String(req.params.slug);
    const m = /^([A-Za-z0-9_-]{8,64})\.png$/.exec(String(req.params.file));
    const p = store.get(slug);
    if (!m || !p || p.cover !== m[1] || !objects) return void res.status(404).end();
    // Link games' covers unfurl for anyone with the URL; private ones are for their makers, hidden or unpublished ones for hosts and admins.
    const role = p.visibility === "private" || p.hidden || p.unpublishedAt !== undefined ? roleOf(req, slug) : undefined;
    if ((p.hidden || p.unpublishedAt !== undefined) && role !== "owner" && role !== "admin") return void res.status(404).end();
    if (p.visibility === "private" && !role) return void res.status(404).end();
    const b = await objects.get(`games/${slug}/gallery/cover-${m[1]}.png`);
    if (!b) return void res.status(404).end();
    res.set({ "content-type": "image/png", "cache-control": p.visibility === "private" ? "private, no-store" : "public, max-age=300", "x-content-type-options": "nosniff" });
    res.end(b);
  });

  // Server-rendered meta tags so a shared link unfurls (Discord, Slack, iMessage).
  router.get("/gallery/:slug", (req, res, next) => {
    if (!d.webDir) return next();
    const index = join(d.webDir, "index.html");
    if (!existsSync(index)) return next();
    const p0 = store.get(String(req.params.slug));
    const a = access(req, p0);
    // A game above the viewer's level (T-31b) does not unfurl either.
    const seen = a.access.ok ? { p: p0! } : a.access.why === "level" ? { p: { ...p0!, hidden: true } } : undefined;
    const origin = d.publicUrl ?? `${req.protocol}://${req.get("host")}`;
    const html = readFileSync(index, "utf8");
    res.set({ "content-type": "text/html; charset=utf-8", "cache-control": "no-cache" });
    if (!seen || seen.p.unpublishedAt !== undefined || seen.p.hidden) return void res.status(seen ? 200 : 404).send(injectMeta(html, { title: "BuildParty games", description: "Games friends made together." }));
    const p = seen.p;
    const cover = coverUrl(p);
    res.send(
      injectMeta(html, {
        title: `${p.title} on BuildParty`,
        description: p.pitch,
        image: cover ? origin + cover : undefined,
        url: origin + `/gallery/${enc(p.slug)}`,
        noindex: p.visibility !== "public",
      }),
    );
  });

  return {
    router,
    play,
    viewable: (req, slug) => !!canSee(req, store.get(slug)),
    buildHeaders: BUILD_HEADERS,
    store,
    control: {
      setHidden: (slug, hidden) => store.setHidden(slug, hidden),
      unpublish: (slug) => store.takeDown(slug),
      clearTakedown: (slug) => store.clearTakedown(slug),
      describe(slug) {
        const p = store.get(slug);
        if (!p) return undefined;
        const parties = partiesOf(slug);
        return { title: p.title, ownerAccountIds: d.auth.hostAccounts(parties), hidden: p.hidden || p.unpublishedAt !== undefined || p.takenDownAt !== undefined };
      },
    },
    published(gameId) {
      const p = store.get(gameId);
      if (!p || p.unpublishedAt !== undefined || p.hidden) return undefined;
      return { version: p.version, title: p.title, pitch: p.pitch, visibility: p.visibility };
    },
    allowExport(gameId, req) {
      const p = store.get(gameId);
      if (!p || p.unpublishedAt !== undefined || p.hidden || p.visibility === "private") return false;
      if (!levelFits(p.contentLevel, viewerLevel(req))) return false;
      const version = typeof req.query.version === "string" ? req.query.version : "";
      if (!p.versions.some((v) => v.version === version)) return false;
      if (p.visibility === "public") return true;
      const k = typeof req.query.k === "string" ? req.query.k : "";
      return !!k && sameKey(k, p.linkKey);
    },
  };
}

