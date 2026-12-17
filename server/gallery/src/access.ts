/**
 * T-31b: one rule for who may see a published game and which of its builds,
 * used by the game page, the recipe, plays, reports, the frozen gallery builds
 * and the party server's /play/<slug>--v<n>/ route, so they can't drift apart.
 */
import { timingSafeEqual } from "node:crypto";
import { CONTENT_LEVELS, type ContentLevel, type Published } from "./store.ts";

/** The viewer's strongest tie to a game: admin, owner (hosts a party that made it), maker (any seat in one). */
export type Role = "admin" | "owner" | "maker";

export interface Viewer {
  role?: Role;
  /** The friends-only link key the viewer presented (?k=). */
  key?: string;
  /** The viewer's content level: "everyone" unless they chose more (account setting or guest toggle). */
  level: ContentLevel;
}

/**
 * - not-found: the viewer may not know the game (or that version) exists;
 * - level: the game is above the viewer's content level (they may raise it).
 */
export type Access = { ok: true } | { ok: false; why: "not-found" | "level" };

export function sameKey(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** True when content at `game` level may be shown to a viewer at `viewer` level. */
export function levelFits(game: ContentLevel, viewer: ContentLevel): boolean {
  return CONTENT_LEVELS.indexOf(game) <= CONTENT_LEVELS.indexOf(viewer);
}

/**
 * May this viewer see the game, and (when `version` is given) that build?
 *
 * - Owners and admins: always (moderation and their own game).
 * - Unpublished, hidden or taken-down games: nobody else.
 * - Makers: their own party's game, any build, any level.
 * - Everyone else: public games (any build of them), and link games with the
 *   key (only versions that were published; `version` "" is the party's
 *   current, unversioned build).
 *   Above the viewer's content level: refused with `level`.
 */
export function canView(viewer: Viewer, game: Published | undefined, version?: string): Access {
  const no = { ok: false, why: "not-found" } as const;
  if (!game) return no;
  if (viewer.role === "owner" || viewer.role === "admin") return { ok: true };
  if (game.unpublishedAt !== undefined || game.hidden || game.takenDownAt !== undefined) return no;
  if (viewer.role === "maker") return { ok: true };
  const open = game.visibility === "public" || (game.visibility === "link" && !!viewer.key && sameKey(viewer.key, game.linkKey));
  if (!open) return no;
  // A link game's other builds stay with the party; a public game's builds are public
  // (its party's playtest links keep working for guests without an account).
  if (version !== undefined && game.visibility !== "public" && !game.versions.some((v) => v.version === version)) return no;
  if (!levelFits(game.contentLevel, viewer.level)) return { ok: false, why: "level" };
  return { ok: true };
}

/**
 * T-32a: a party member's play link carries a signed /play ticket as a path
 * segment pair, `/play/<folder>/_t/<ticket>/...`, so a guest without an
 * account can open their party's builds of a private or link-only game.
 * It is in the path, not a cookie, because builds run sandboxed (an opaque
 * origin), and their own fetches of .wasm and .pck send no cookies; relative
 * URLs keep the segment. Returns the path segments without it, and the ticket.
 */
export const PLAY_TICKET_SEGMENT = "_t";

export function splitPlayTicket(segments: string[]): { segments: string[]; ticket: string } {
  if (segments.length >= 3 && segments[1] === PLAY_TICKET_SEGMENT && segments[2]) {
    return { segments: [segments[0]!, ...segments.slice(3)], ticket: segments[2] };
  }
  return { segments, ticket: "" };
}

/**
 * Adds a ticket to a same-site play link (`/play/<folder>/...`, relative or
 * on `origin`); other links come back unchanged.
 */
export function withPlayTicket(url: string, ticket: string, origin?: string): string {
  let u: URL;
  try {
    u = new URL(url, "http://relative.invalid");
  } catch {
    return url;
  }
  const relative = u.origin === "http://relative.invalid" && !/^[a-z][a-z0-9+.-]*:/i.test(url) && !url.startsWith("//");
  if (!relative && (!origin || u.origin !== new URL(origin).origin)) return url;
  const m = /^\/play\/([^/]+)(\/.*)?$/.exec(u.pathname);
  if (!m || (m[2] ?? "").startsWith(`/${PLAY_TICKET_SEGMENT}/`)) return url;
  const path = `/play/${m[1]}/${PLAY_TICKET_SEGMENT}/${encodeURIComponent(ticket)}${m[2] ?? "/"}`;
  return relative ? `${path}${u.search}${u.hash}` : `${u.origin}${path}${u.search}${u.hash}`;
}
