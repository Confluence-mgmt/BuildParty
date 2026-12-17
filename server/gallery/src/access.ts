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
