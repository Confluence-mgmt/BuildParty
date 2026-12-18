/**
 * Published games (T-29), in the party server's SQLite database.
 *
 * One row per game id (the game's slug in the store). A row stays after an
 * unpublish (unpublishedAt set) so remix credit chains can say "original
 * removed" and a republish keeps its link key, build key and play count.
 */
import { randomBytes } from "node:crypto";
import type Database from "better-sqlite3";

export const VISIBILITIES = ["private", "link", "public"] as const;
export type Visibility = (typeof VISIBILITIES)[number];
export const CONTENT_LEVELS = ["everyone", "teen", "mature"] as const;
export type ContentLevel = (typeof CONTENT_LEVELS)[number];
export const SORTS = ["new", "plays", "remixes"] as const;
export type Sort = (typeof SORTS)[number];

/** Levels a viewer at `level` sees: everyone < teen < mature. */
export function levelsUpTo(level: ContentLevel): ContentLevel[] {
  return CONTENT_LEVELS.slice(0, CONTENT_LEVELS.indexOf(level) + 1);
}

/** T-31b: what the frozen web build of a version held at publish time. */
export interface BuildManifest {
  /** SHA-256 over the sorted file list and each file's SHA-256. */
  hash: string;
  /** Each file's SHA-256 (hex). */
  files: Record<string, string>;
}

export interface PublishedVersion {
  version: string;
  commit: string;
  at: number;
  /** T-31b: the frozen build's content hashes, recorded when this version passed the publish checks. */
  build?: BuildManifest;
}

export interface Published {
  slug: string;
  title: string;
  pitch: string;
  tags: string[];
  genre?: string;
  visibility: Visibility;
  contentLevel: ContentLevel;
  /** The version the Play button runs. */
  version: string;
  commit: string;
  /** Every version ever published, oldest first (the game page's Versions). */
  versions: PublishedVersion[];
  /** Secret part of a friends-only link (?k=). */
  linkKey: string;
  /** Secret path part of the build and recipe file URLs. */
  buildKey: string;
  /** Cover image id in the object store, when there is one. */
  cover?: string;
  /** The recipe frozen at publish time (already redacted). */
  recipe: unknown;
  publishedBy: string;
  publishedAt: number;
  updatedAt: number;
  unpublishedAt?: number;
  /** T-31b: an admin took the game down; the host can't publish it again until an admin restores it. */
  takenDownAt?: number;
  hidden: boolean;
  plays: number;
}

export const GALLERY_DDL = `
CREATE TABLE IF NOT EXISTS gallery_games (
  slug TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  pitch TEXT NOT NULL,
  tags TEXT NOT NULL,
  genre TEXT,
  visibility TEXT NOT NULL,
  content_level TEXT NOT NULL,
  version TEXT NOT NULL,
  commit_sha TEXT NOT NULL,
  versions TEXT NOT NULL,
  link_key TEXT NOT NULL,
  build_key TEXT NOT NULL,
  cover TEXT,
  recipe TEXT NOT NULL,
  published_by TEXT NOT NULL,
  published_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  unpublished_at INTEGER,
  hidden INTEGER NOT NULL DEFAULT 0,
  plays INTEGER NOT NULL DEFAULT 0,
  taken_down_at INTEGER
);
CREATE TABLE IF NOT EXISTS gallery_plays (
  slug TEXT NOT NULL,
  day TEXT NOT NULL,
  viewer TEXT NOT NULL,
  PRIMARY KEY (slug, day, viewer)
);
-- UI-6: "friends played" looks plays up by viewer.
CREATE INDEX IF NOT EXISTS gallery_plays_viewer ON gallery_plays (viewer);
`;

interface Row {
  slug: string;
  title: string;
  pitch: string;
  tags: string;
  genre: string | null;
  visibility: string;
  content_level: string;
  version: string;
  commit_sha: string;
  versions: string;
  link_key: string;
  build_key: string;
  cover: string | null;
  recipe: string;
  published_by: string;
  published_at: number;
  updated_at: number;
  unpublished_at: number | null;
  hidden: number;
  plays: number;
  taken_down_at: number | null;
}

function fromRow(r: Row): Published {
  return {
    slug: r.slug,
    title: r.title,
    pitch: r.pitch,
    tags: JSON.parse(r.tags) as string[],
    genre: r.genre ?? undefined,
    visibility: r.visibility as Visibility,
    contentLevel: r.content_level as ContentLevel,
    version: r.version,
    commit: r.commit_sha,
    versions: JSON.parse(r.versions) as PublishedVersion[],
    linkKey: r.link_key,
    buildKey: r.build_key,
    cover: r.cover ?? undefined,
    recipe: JSON.parse(r.recipe) as unknown,
    publishedBy: r.published_by,
    publishedAt: r.published_at,
    updatedAt: r.updated_at,
    unpublishedAt: r.unpublished_at ?? undefined,
    takenDownAt: r.taken_down_at ?? undefined,
    hidden: !!r.hidden,
    plays: r.plays,
  };
}

/** A publish while an admin's takedown stands. */
export class TakenDownError extends Error {
  constructor(readonly slug: string) {
    super(`${slug} was taken down by an admin`);
  }
}

export const newKey = () => randomBytes(18).toString("base64url");

export interface PublishInput {
  slug: string;
  title: string;
  pitch: string;
  tags: string[];
  genre?: string;
  visibility: Visibility;
  contentLevel: ContentLevel;
  version: string;
  commit: string;
  /** T-31b: the frozen build's hashes for this version. */
  build?: BuildManifest;
  cover?: string;
  recipe: unknown;
  publishedBy: string;
}

export interface ListQuery {
  sort?: Sort;
  genre?: string;
  level?: ContentLevel;
  q?: string;
  limit?: number;
  offset?: number;
}

/** T-32a: does a republish show the game to fewer people, or rate it higher, than before? */
function narrows(old: Published, i: { visibility: Visibility; contentLevel: ContentLevel }): boolean {
  return VISIBILITIES.indexOf(i.visibility) < VISIBILITIES.indexOf(old.visibility) || CONTENT_LEVELS.indexOf(i.contentLevel) > CONTENT_LEVELS.indexOf(old.contentLevel);
}

export class GalleryStore {
  constructor(
    readonly sqlite: Database.Database,
    private now: () => number = () => Date.now(),
  ) {
    sqlite.exec(GALLERY_DDL);
    // T-31b: databases made before the takedown flag.
    const cols = sqlite.prepare("PRAGMA table_info(gallery_games)").all() as { name: string }[];
    if (!cols.some((c) => c.name === "taken_down_at")) sqlite.exec("ALTER TABLE gallery_games ADD COLUMN taken_down_at INTEGER");
  }

  get(slug: string): Published | undefined {
    const r = this.sqlite.prepare("SELECT * FROM gallery_games WHERE slug = ?").get(slug) as Row | undefined;
    return r ? fromRow(r) : undefined;
  }

  /** Published right now (not unpublished; hidden games still count, they are just not shown). */
  isLive(slug: string): boolean {
    const p = this.get(slug);
    return !!p && p.unpublishedAt === undefined;
  }

  /**
   * Publishes (or republishes) a version. Keys and the play count survive a republish.
   * Throws TakenDownError while an admin's takedown stands.
   */
  publish(i: PublishInput): Published {
    const old = this.get(i.slug);
    if (old?.takenDownAt !== undefined) throw new TakenDownError(i.slug);
    const t = this.now();
    const entry: PublishedVersion = { version: i.version, commit: i.commit, at: t, ...(i.build ? { build: i.build } : {}) };
    const versions = [...(old?.versions ?? []).filter((v) => v.version !== i.version), entry];
    const row = {
      slug: i.slug,
      title: i.title,
      pitch: i.pitch,
      tags: JSON.stringify(i.tags),
      genre: i.genre ?? null,
      visibility: i.visibility,
      content_level: i.contentLevel,
      version: i.version,
      commit_sha: i.commit,
      versions: JSON.stringify(versions),
      link_key: old?.linkKey ?? newKey(),
      // T-32a: narrower visibility or a higher content level retires the old file URLs
      // (/gallery-files/ checks only the key), as setVisibility does.
      build_key: old && !narrows(old, i) ? old.buildKey : newKey(),
      cover: i.cover ?? old?.cover ?? null,
      recipe: JSON.stringify(i.recipe),
      published_by: i.publishedBy,
      published_at: old && old.unpublishedAt === undefined ? old.publishedAt : t,
      updated_at: t,
    };
    this.sqlite
      .prepare(
        `INSERT INTO gallery_games (slug, title, pitch, tags, genre, visibility, content_level, version, commit_sha, versions, link_key, build_key, cover, recipe, published_by, published_at, updated_at, unpublished_at, hidden, plays)
         VALUES (@slug, @title, @pitch, @tags, @genre, @visibility, @content_level, @version, @commit_sha, @versions, @link_key, @build_key, @cover, @recipe, @published_by, @published_at, @updated_at, NULL, 0, 0)
         ON CONFLICT(slug) DO UPDATE SET title = @title, pitch = @pitch, tags = @tags, genre = @genre, visibility = @visibility, content_level = @content_level,
           version = @version, commit_sha = @commit_sha, versions = @versions, build_key = @build_key, cover = @cover, recipe = @recipe, published_by = @published_by,
           published_at = @published_at, updated_at = @updated_at, unpublished_at = NULL
         WHERE gallery_games.taken_down_at IS NULL`,
      )
      .run(row);
    return this.get(i.slug)!;
  }

  /**
   * A new build key: build and style-frame URLs handed out before stop working (they
   * are the only capability a sandboxed build's own requests can carry).
   */
  private rotate(slug: string): void {
    this.sqlite.prepare("UPDATE gallery_games SET build_key = ? WHERE slug = ?").run(newKey(), slug);
  }

  /** Changes only the visibility of a published game. Narrowing it retires the old file URLs. */
  setVisibility(slug: string, visibility: Visibility): void {
    const old = this.get(slug);
    this.sqlite.prepare("UPDATE gallery_games SET visibility = ?, updated_at = ? WHERE slug = ?").run(visibility, this.now(), slug);
    if (old && VISIBILITIES.indexOf(visibility) < VISIBILITIES.indexOf(old.visibility)) this.rotate(slug);
  }

  /** Off the gallery and every page (the row stays for credit chains); old file URLs stop working. */
  unpublish(slug: string): void {
    const r = this.sqlite.prepare("UPDATE gallery_games SET unpublished_at = ?, updated_at = ? WHERE slug = ? AND unpublished_at IS NULL").run(this.now(), this.now(), slug);
    if (r.changes) this.rotate(slug);
  }

  /**
   * T-31b: an admin's takedown. Unpublishes the game and keeps it down: a
   * host's publish is refused until an admin clears it (`clearTakedown`).
   */
  takeDown(slug: string): void {
    this.unpublish(slug);
    this.sqlite.prepare("UPDATE gallery_games SET taken_down_at = ?, updated_at = ? WHERE slug = ? AND taken_down_at IS NULL").run(this.now(), this.now(), slug);
  }

  /** T-31b: an admin lifts a takedown. The game stays unpublished until its host publishes it again. */
  clearTakedown(slug: string): void {
    this.sqlite.prepare("UPDATE gallery_games SET taken_down_at = NULL, updated_at = ? WHERE slug = ?").run(this.now(), slug);
  }

  /** T-31 moderation: a hidden game is seen only by its owners and admins; hiding retires the old file URLs. */
  setHidden(slug: string, hidden: boolean): void {
    this.sqlite.prepare("UPDATE gallery_games SET hidden = ?, updated_at = ? WHERE slug = ?").run(hidden ? 1 : 0, this.now(), slug);
    if (hidden) this.rotate(slug);
  }

  /** Counts a play once per viewer per game per UTC day. True when it counted. */
  countPlay(slug: string, viewer: string): boolean {
    const day = new Date(this.now()).toISOString().slice(0, 10);
    const tx = this.sqlite.transaction(() => {
      const r = this.sqlite.prepare("INSERT OR IGNORE INTO gallery_plays (slug, day, viewer) VALUES (?, ?, ?)").run(slug, day, viewer);
      if (r.changes) this.sqlite.prepare("UPDATE gallery_games SET plays = plays + 1 WHERE slug = ?").run(slug);
      return r.changes > 0;
    });
    return tx();
  }

  /** Public, live, not hidden games matching the filters (newest first unless sorted later). */
  listPublic(q: ListQuery = {}): Published[] {
    const where = ["visibility = 'public'", "unpublished_at IS NULL", "hidden = 0"];
    const args: unknown[] = [];
    if (q.genre) {
      where.push("lower(genre) = lower(?)");
      args.push(q.genre);
    }
    const levels = levelsUpTo(q.level ?? "everyone");
    where.push(`content_level IN (${levels.map(() => "?").join(", ")})`);
    args.push(...levels);
    const text = q.q?.trim();
    if (text) {
      const like = `%${text.toLowerCase().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      where.push("(lower(title) LIKE ? ESCAPE '\\' OR lower(pitch) LIKE ? ESCAPE '\\')");
      args.push(like, like);
    }
    const order = q.sort === "plays" ? "plays DESC, published_at DESC" : "published_at DESC";
    const rows = this.sqlite.prepare(`SELECT * FROM gallery_games WHERE ${where.join(" AND ")} ORDER BY ${order}`).all(...args) as Row[];
    return rows.map(fromRow);
  }

  /**
   * UI-6: how many of this account's friends played each game (distinct accounts, any day).
   * Friends = other accounts linked to a seat in any party this account has a seat in
   * (T-27's account_members, on the same database). Read-only; an empty map when the
   * accounts table is not there (a gallery without accounts).
   */
  friendsPlayed(accountId: string): Map<string, number> {
    const out = new Map<string, number>();
    try {
      const rows = this.sqlite
        .prepare(
          `SELECT p.slug AS slug, COUNT(DISTINCT p.viewer) AS n FROM gallery_plays p
           WHERE p.viewer IN (
             SELECT 'a:' || f.account_id FROM account_members f
             WHERE f.party_id IN (SELECT m.party_id FROM account_members m WHERE m.account_id = ?) AND f.account_id <> ?
           )
           GROUP BY p.slug`,
        )
        .all(accountId, accountId) as { slug: string; n: number }[];
      for (const r of rows) out.set(r.slug, r.n);
    } catch (e) {
      if (!/no such table/i.test(String(e))) throw e;
    }
    return out;
  }

  /** Genres of public games, for the filter chips. */
  genres(): string[] {
    const rows = this.sqlite
      .prepare("SELECT DISTINCT genre FROM gallery_games WHERE visibility = 'public' AND unpublished_at IS NULL AND hidden = 0 AND genre IS NOT NULL ORDER BY genre")
      .all() as { genre: string }[];
    return rows.map((r) => r.genre);
  }

  /** Every row the given game ids have (for a host's publish page). */
  many(slugs: string[]): Map<string, Published> {
    const out = new Map<string, Published>();
    for (const s of slugs) {
      const p = this.get(s);
      if (p) out.set(s, p);
    }
    return out;
  }
}
