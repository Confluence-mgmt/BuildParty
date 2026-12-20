/**
 * GameStore (T-28): every user game is its own bare git repo on the data
 * volume, outside the BuildParty source repo.
 *
 *   <root>/<gameId>.git     the game's history; versions are tags
 *   <root>/<gameId>/        its workspace: a git worktree on `main` that the
 *                           harness, the merge queue, live reload and the
 *                           playtest loop edit in place (commits and tags made
 *                           there land in the bare repo directly)
 *   <root>/.versions/<gameId>/<version>/   read-only checkouts of a tag (worlds)
 *   <root>/.trash/<gameId>-<time>/          soft-deleted games
 *
 * The default root is the party server's games folder (data/games), so the
 * workspace path of a game is the same `<gamesDir>/<slug>` the party server
 * already used: callers that only know a folder keep working.
 */
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { randomBytes } from "node:crypto";
import { checkGameId, checkRepoPath, checkVersion, git, gitRaw, STORE_AUTHOR, type Author } from "./git.ts";
import type { ObjectStore } from "./objects.ts";

export const MAIN = "main";
/** Lines every game repo ignores (Godot's import cache, temp files). */
/** T-54b: `.buildparty/attempts/` is the harness's failure memory (worker-written text): never part of a game's history. */
export const DEFAULT_IGNORE = [".godot/", "*.import.tmp", ".DS_Store", ".buildparty/attempts/"];
/** Never copied from a kit or fixture into a new game. */
const KIT_SKIP = new Set([".git", ".godot", ".buildparty"]);

export interface GameMeta {
  id: string;
  createdAt: string;
  /** The kit or template the game started from (name and the folder it came from, relative to the repo when known). */
  kit?: { name: string; source?: string };
  /** A game made from another game's tag (T-30 remix builds on this). */
  fromTag?: { gameId: string; version: string };
  /**
   * T-30: the game is a remix of another game's published version. Written
   * once by create() and never changed (the credit chain is frozen): the
   * original, then the original's own chain, nearest first.
   */
  remixOf?: RemixOf;
  /** People credited in the export README (display names). */
  credits: string[];
  /** Parties that made or worked on the game (their members may export it). */
  parties?: string[];
  /** How the game got into the store. */
  origin: "kit" | "tag" | "adopted" | "migrated";
  deletedAt?: string;
}

/** One game in a credit chain (T-30): what it was called and who made it, as it was when remixed. */
export interface CreditLink {
  gameId: string;
  version: string;
  title: string;
  authors: string[];
  /** The game's createdAt when it was credited: a later game reusing a deleted id is not the same game. */
  createdAt?: string;
}

/** The original a remix started from, plus that original's own chain (nearest first). */
export interface RemixOf extends CreditLink {
  chain: CreditLink[];
  /**
   * The remix point (set by create()): the export credits only work after it.
   * T-30b: the remix repo's own first commit (the snapshot); remixes made
   * before T-30b hold the original's commit here.
   */
  commit?: string;
  /** T-30b: the git tree id of the scrubbed snapshot the remix started from (set by create()). */
  snapshotHash?: string;
  /** The original's pitch and build lines, for the Director's remix opening. */
  base?: { pitch: string; genre?: string; mechanics: string[] };
  /**
   * T-52b: the class B (CC-BY) asset credit lines the original had (its own
   * library lines plus what it inherited), frozen: they stay in the remix's
   * credits page and export README even if the remix drops the asset line.
   */
  assetCredits?: { id: string; line: string }[];
}

export interface Version {
  version: string;
  commit: string;
  date: string;
  message: string;
}

export class NotFoundError extends Error {}
/** T-32a: the game id is taken (also when another process took it a moment ago). */
export class AlreadyExistsError extends Error {}

/** mkdir that fails when the folder exists: the atomic "this id is mine" step (T-32a). */
function claimDir(dir: string): boolean {
  try {
    mkdirSync(dir);
    return true;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "EEXIST") return false;
    throw e;
  }
}

export interface CreateOptions {
  credits?: string[];
  /** T-30 (fromSnapshot only, T-30b): makes the game a remix. Its credits start empty; the original's makers live here. */
  remixOf?: RemixOf;
  message?: string;
  author?: Author;
}

export type CreateSource =
  /** A kit, template or fixture folder: copied without .git, .godot and .buildparty. */
  | { fromKit: string; kitName?: string }
  /** Another game's version (its full history up to that tag comes along). Not for remixes: see fromSnapshot. */
  | { fromTag: { gameId: string; version: string } }
  /**
   * T-30b (remix): one new commit, no history, holding only the files of
   * another game's version that `select` keeps; "rewrite" files go through
   * `rewrite` first (the public export's scrub). See `publicSnapshot()` in
   * export.ts.
   */
  | { fromSnapshot: SnapshotSource };

/** What a snapshot copies of a game's version (T-30b). */
export interface SnapshotSource {
  gameId: string;
  version: string;
  /** Per committed file: copy it as is, copy it rewritten, or leave it out (undefined). */
  select: (path: string) => "keep" | "rewrite" | undefined;
  rewrite: (path: string, body: Buffer) => Buffer;
  message?: string;
}

export interface GameStoreOptions {
  /** Folder holding <id>.git and <id>/ (the party server's gamesDir). */
  root: string;
  /** Where web builds per version go (local disk or R2). */
  objects?: ObjectStore;
}

export class GameStore {
  readonly root: string;
  readonly objects?: ObjectStore;

  constructor(o: GameStoreOptions) {
    this.root = resolve(o.root);
    this.objects = o.objects;
    mkdirSync(this.root, { recursive: true });
  }

  repoDir(id: string): string {
    return join(this.root, `${checkGameId(id)}.git`);
  }

  workspaceDir(id: string): string {
    return join(this.root, checkGameId(id));
  }

  private metaFile(id: string): string {
    return join(this.repoDir(id), "buildparty.json");
  }

  exists(id: string): boolean {
    return existsSync(join(this.repoDir(id), "HEAD"));
  }

  meta(id: string): GameMeta {
    if (!this.exists(id)) throw new NotFoundError(`no game ${id}`);
    const f = this.metaFile(id);
    if (!existsSync(f)) return { id, createdAt: statSync(this.repoDir(id)).mtime.toISOString(), credits: [], origin: "adopted" };
    return JSON.parse(readFileSync(f, "utf8")) as GameMeta;
  }

  private writeMeta(m: GameMeta): void {
    const f = this.metaFile(m.id);
    const tmp = `${f}.tmp-${process.pid}`;
    writeFileSync(tmp, JSON.stringify(m, null, 2) + "\n");
    renameSync(tmp, f);
  }

  /** Adds names to the game's credits (kept in order, no duplicates). */
  credit(id: string, ...names: string[]): GameMeta {
    const m = this.meta(id);
    for (const n of names.map((s) => s.trim().slice(0, 80)).filter(Boolean)) if (!m.credits.includes(n)) m.credits.push(n);
    this.writeMeta(m);
    return m;
  }

  /** Records that a party worked on the game. */
  addParty(id: string, partyId: string): GameMeta {
    const m = this.meta(id);
    m.parties = [...new Set([...(m.parties ?? []), String(partyId).slice(0, 128)])];
    this.writeMeta(m);
    return m;
  }

  /** Every game in the store (soft-deleted ones are in .trash, not here). */
  list(): GameMeta[] {
    return readdirSync(this.root)
      .filter((n) => n.endsWith(".git") && !n.startsWith("."))
      .map((n) => n.slice(0, -4))
      .filter((id) => {
        try {
          return this.exists(checkGameId(id));
        } catch {
          return false;
        }
      })
      .sort()
      .map((id) => this.meta(id));
  }

  /**
   * Makes a new game from a kit folder or from another game's tag. T-32a: the
   * id is claimed atomically first (an exclusive mkdir of <id>.git, then of
   * the workspace), so two creates of one id, even in two processes at the
   * same moment, never share a folder: the second gets AlreadyExistsError.
   */
  create(id: string, src: CreateSource, o: CreateOptions = {}): GameMeta {
    checkGameId(id);
    if (this.exists(id)) throw new AlreadyExistsError(`game ${id} already exists`);
    const ws = this.workspaceDir(id);
    if (existsSync(ws)) throw new AlreadyExistsError(`${ws} already exists; use adopt() to bring an existing folder in`);
    if ("fromKit" in src && !existsSync(join(resolve(src.fromKit), "project.godot"))) throw new Error(`${resolve(src.fromKit)} is not a Godot project`);
    if ("fromTag" in src) {
      checkGameId(src.fromTag.gameId);
      checkVersion(src.fromTag.version);
      if (!this.exists(src.fromTag.gameId)) throw new NotFoundError(`no game ${src.fromTag.gameId}`);
    }
    const repo = this.repoDir(id);
    if (!claimDir(repo)) throw new AlreadyExistsError(`game ${id} already exists`);
    if (!claimDir(ws)) {
      rmSync(repo, { recursive: true, force: true });
      throw new AlreadyExistsError(`${ws} already exists`);
    }
    try {
      return this.createClaimed(id, src, o);
    } catch (e) {
      // Leave nothing half-made behind (the id becomes free again).
      rmSync(ws, { recursive: true, force: true });
      rmSync(repo, { recursive: true, force: true });
      throw e;
    }
  }

  /**
   * T-32a: a new game under a free id made from `base` (base, base-2,
   * base-3, ...), claimed atomically: concurrent calls with the same base, in
   * any number of processes, each get their own id, folder and history.
   */
  createUnique(base: string, src: CreateSource, o: CreateOptions = {}): GameMeta {
    let stem = base
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 56)
      .replace(/-+$/, "");
    if (!stem) stem = "game";
    for (let n = 1; n <= 1000; n++) {
      const id = n === 1 ? stem : `${stem}-${n}`;
      if (this.exists(id) || existsSync(this.workspaceDir(id))) continue;
      try {
        return this.create(id, src, o);
      } catch (e) {
        if (e instanceof AlreadyExistsError) continue;
        throw e;
      }
    }
    throw new Error(`no free game id for ${base}`);
  }

  /** create() after the repo and workspace folders were claimed (both exist, empty). */
  private createClaimed(id: string, src: CreateSource, o: CreateOptions): GameMeta {
    const ws = this.workspaceDir(id);
    const createdAt = new Date().toISOString();
    if ("fromKit" in src) {
      const kit = resolve(src.fromKit);
      for (const name of readdirSync(kit)) {
        if (KIT_SKIP.has(name)) continue;
        cpSync(join(kit, name), join(ws, name), { recursive: true, verbatimSymlinks: true });
      }
      this.adopt(id, ws, { ...o, message: o.message ?? `New game from ${src.kitName ?? basename(kit)}` });
      const m: GameMeta = { id, createdAt, kit: { name: src.kitName ?? basename(kit), source: kit }, credits: [], origin: "kit" };
      this.writeMeta(m);
      return o.credits?.length ? this.credit(id, ...o.credits) : m;
    }
    if ("fromSnapshot" in src) return this.createFromSnapshot(id, src.fromSnapshot, o, createdAt);
    // A remix never carries the original's history (T-30b): it must come from a scrubbed snapshot.
    if (o.remixOf) throw new Error("a remix is made from a snapshot (fromSnapshot), not from a tag's history");
    const from = src.fromTag;
    const commit = this.resolve(from.gameId, from.version);
    // The workspace is made by attach (git worktree add), from the empty claimed folder.
    rmSync(ws, { recursive: true, force: true });
    const repo = this.repoDir(id);
    git(["init", "-q", "--bare", "-b", MAIN, repo]);
    // Only that version's history: fetch the tag's commit into main (tags of the original stay behind).
    git(["fetch", "-q", "--no-tags", this.repoDir(from.gameId), `${commit}:refs/heads/${MAIN}`], { gitDir: repo });
    this.attach(id);
    const parent = this.meta(from.gameId);
    const m: GameMeta = {
      id,
      createdAt,
      kit: parent.kit,
      fromTag: { gameId: from.gameId, version: from.version },
      credits: [...parent.credits],
      origin: "tag",
    };
    this.writeMeta(m);
    return o.credits?.length ? this.credit(id, ...o.credits) : m;
  }

  /**
   * T-30b: a new game whose repo starts with ONE commit (no parent) holding
   * only the selected files of another game's version. Nothing else of the
   * original's repo is copied: no history (so no secret deleted before
   * publishing), no tags, no unselected file. Unchanged files are copied as
   * the exact blobs (one pack of just those objects); rewritten ones are
   * written fresh. The link to the original is metadata (`remixOf`).
   */
  private createFromSnapshot(id: string, from: SnapshotSource, o: CreateOptions, createdAt: string): GameMeta {
    checkGameId(from.gameId);
    checkVersion(from.version);
    if (!this.exists(from.gameId)) throw new NotFoundError(`no game ${from.gameId}`);
    const src = this.repoDir(from.gameId);
    const commit = this.resolve(from.gameId, from.version);
    const entries: { mode: string; sha: string; path: string; how: "keep" | "rewrite" }[] = [];
    for (const line of git(["ls-tree", "-r", "-z", "--full-tree", commit], { gitDir: src }).split("\0")) {
      if (!line) continue;
      const tab = line.indexOf("\t");
      const [mode, type, sha] = line.slice(0, tab).split(" ");
      const path = line.slice(tab + 1);
      // Only plain files and links (no submodule commits); rewritten files must be plain files.
      if (type !== "blob") continue;
      const how = from.select(path);
      if (!how || (how === "rewrite" && mode === "120000")) continue;
      entries.push({ mode, sha, path, how });
    }
    const repo = this.repoDir(id);
    const index = join(repo, "snapshot-index");
    try {
      git(["init", "-q", "--bare", "-b", MAIN, repo]);
      const keep = [...new Set(entries.filter((e) => e.how === "keep").map((e) => e.sha))];
      if (keep.length) {
        const pack = gitRaw(["pack-objects", "-q", "--stdout"], { gitDir: src, input: keep.join("\n") + "\n" }).stdout;
        git(["unpack-objects", "-q"], { gitDir: repo, input: pack });
      }
      const lines: string[] = [];
      for (const e of entries) {
        let sha = e.sha;
        if (e.how === "rewrite") {
          const body = gitRaw(["cat-file", "blob", e.sha], { gitDir: src }).stdout;
          sha = git(["hash-object", "-w", "--stdin"], { gitDir: repo, input: from.rewrite(e.path, body) }).trim();
        }
        lines.push(`${e.mode} ${sha}\t${e.path}`);
      }
      const env = { gitDir: repo, indexFile: index };
      git(["read-tree", "--empty"], env);
      if (lines.length) git(["update-index", "-z", "--index-info"], { ...env, input: lines.join("\0") + "\0" });
      const tree = git(["write-tree"], env).trim();
      const root = git(["commit-tree", tree, "-m", (from.message ?? `Remix of ${from.gameId} ${from.version}`).slice(0, 2000)], { gitDir: repo, author: o.author ?? STORE_AUTHOR }).trim();
      git(["update-ref", `refs/heads/${MAIN}`, root], { gitDir: repo });
      rmSync(index, { force: true });
      // The workspace is made by attach (git worktree add), from the empty claimed folder.
      rmSync(this.workspaceDir(id), { recursive: true, force: true });
      this.attach(id);
      const parent = this.meta(from.gameId);
      const m: GameMeta = {
        id,
        createdAt,
        kit: parent.kit,
        fromTag: { gameId: from.gameId, version: from.version },
        credits: o.remixOf ? [] : [...parent.credits],
        origin: "tag",
        ...(o.remixOf ? { remixOf: { ...structuredClone(o.remixOf), commit: root, snapshotHash: tree } } : {}),
      };
      this.writeMeta(m);
      return o.credits?.length ? this.credit(id, ...o.credits) : m;
    } catch (e) {
      rmSync(this.workspaceDir(id), { recursive: true, force: true });
      rmSync(repo, { recursive: true, force: true });
      throw e;
    }
  }

  /**
   * Makes a game from a ref in another git repo (the migration): that ref's
   * history becomes the game's `main`, then the workspace is checked out.
   */
  importRef(id: string, sourceGitDir: string, ref: string, meta: Omit<GameMeta, "id" | "createdAt" | "credits"> & { credits?: string[] }): GameMeta {
    checkGameId(id);
    if (this.exists(id)) throw new Error(`game ${id} already exists`);
    if (existsSync(this.workspaceDir(id))) throw new Error(`${this.workspaceDir(id)} already exists`);
    if (!/^refs\/[A-Za-z0-9._/-]+$/.test(ref) || ref.includes("..")) throw new Error(`bad ref ${ref}`);
    const repo = this.repoDir(id);
    git(["init", "-q", "--bare", "-b", MAIN, repo]);
    try {
      git(["fetch", "-q", "--no-tags", resolve(sourceGitDir), `${ref}:refs/heads/${MAIN}`], { gitDir: repo });
    } catch (e) {
      rmSync(repo, { recursive: true, force: true });
      throw e;
    }
    this.attach(id);
    const m: GameMeta = { ...meta, id, createdAt: new Date().toISOString(), credits: meta.credits ?? [] };
    this.writeMeta(m);
    return m;
  }

  /**
   * Brings an existing game folder into the store as <id>'s workspace, in
   * place. A folder that is its own git repo (T-16's playtest versions) keeps
   * its whole history and tags; uncommitted work is committed first. A plain
   * folder becomes the first commit. Nothing in the folder is lost (ignored
   * files such as .godot/ stay where they are).
   */
  adopt(id: string, dir: string, o: CreateOptions & { origin?: GameMeta["origin"]; kit?: GameMeta["kit"] } = {}): GameMeta {
    checkGameId(id);
    dir = resolve(dir);
    if (dir !== this.workspaceDir(id)) throw new Error(`a game's workspace must be ${this.workspaceDir(id)}`);
    if (this.exists(id)) {
      if (this.isWorkspace(id)) return this.meta(id);
      throw new Error(`game ${id} already exists`);
    }
    if (!existsSync(dir)) throw new Error(`${dir} does not exist`);
    const repo = this.repoDir(id);
    const author = o.author ?? STORE_AUTHOR;
    const dotGit = join(dir, ".git");
    let pending = false;
    if (existsSync(dotGit) && statSync(dotGit).isDirectory()) {
      // Its own repo (T-16): clone it bare (branches and tags come along). Nothing runs in the old
      // repo with its own config (a worker could have written it before T-28); pending work is
      // committed after the move, under the store's clean config.
      git(["clone", "-q", "--bare", "--no-local", "--no-hardlinks", dir, repo]);
      const cur = gitRaw(["symbolic-ref", "--short", "HEAD"], { gitDir: repo, okCodes: [1, 128] }).stdout.toString().trim();
      if (cur && cur !== MAIN) {
        if (gitRaw(["rev-parse", "--verify", "-q", `refs/heads/${cur}`], { gitDir: repo, okCodes: [1, 128] }).code === 0) git(["branch", "-f", MAIN, cur], { gitDir: repo });
        git(["symbolic-ref", "HEAD", `refs/heads/${MAIN}`], { gitDir: repo });
      }
      gitRaw(["remote", "remove", "origin"], { gitDir: repo, okCodes: [2] });
      rmSync(dotGit, { recursive: true, force: true });
      pending = true;
    } else if (existsSync(dotGit)) {
      throw new Error(`${dir} is a worktree of another repo`);
    } else {
      git(["init", "-q", "--bare", "-b", MAIN, repo]);
      ensureIgnore(dir);
      const index = join(repo, "adopt-index");
      const env = { gitDir: repo, workTree: dir, cwd: dir, author, indexFile: index };
      stripNestedGit(dir);
      git(["add", "-A", "--", "."], env);
      git(["commit", "-q", "--allow-empty", "-m", o.message ?? "First version in the game store"], env);
      rmSync(index, { force: true });
    }
    if (pending && gitRaw(["rev-parse", "--verify", "-q", `refs/heads/${MAIN}`], { gitDir: repo, okCodes: [1, 128] }).code !== 0) {
      // An old repo without a single commit: start main from its files.
      ensureIgnore(dir);
      const index = join(repo, "adopt-index");
      const env = { gitDir: repo, workTree: dir, cwd: dir, author, indexFile: index };
      stripNestedGit(dir);
      git(["add", "-A", "--", "."], env);
      git(["commit", "-q", "--allow-empty", "-m", o.message ?? "First version in the game store"], env);
      rmSync(index, { force: true });
      pending = false;
    }
    this.attach(id);
    if (pending) {
      ensureIgnore(dir);
      this.commitIn(dir, "Work in progress before moving into the game store", author);
    }
    const m: GameMeta = { id, createdAt: new Date().toISOString(), credits: [], origin: o.origin ?? "adopted", kit: o.kit };
    this.writeMeta(m);
    return o.credits?.length ? this.credit(id, ...o.credits) : m;
  }

  /** True when <root>/<id>/ is a live worktree of <id>.git. */
  isWorkspace(id: string): boolean {
    const ws = this.workspaceDir(id);
    if (!existsSync(join(ws, ".git")) || statSync(join(ws, ".git")).isDirectory()) return false;
    try {
      const common = git(["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: ws });
      return resolve(common) === this.repoDir(id);
    } catch {
      return false;
    }
  }

  /**
   * Turns the folder at <root>/<id>/ (if any) into a worktree of <id>.git on
   * main without touching its files: the folder moves aside, git makes an
   * empty worktree there, the files move back and the index is refreshed.
   */
  private attach(id: string): void {
    const repo = this.repoDir(id);
    const ws = this.workspaceDir(id);
    git(["worktree", "prune"], { gitDir: repo });
    if (!existsSync(ws)) {
      git(["worktree", "add", "-q", ws, MAIN], { gitDir: repo });
      return;
    }
    const aside = `${ws}.attach-${randomBytes(4).toString("hex")}`;
    renameSync(ws, aside);
    try {
      git(["worktree", "add", "-q", "--no-checkout", ws, MAIN], { gitDir: repo });
    } catch (e) {
      renameSync(aside, ws);
      throw e;
    }
    const moved: string[] = [];
    try {
      for (const name of readdirSync(aside)) {
        if (name === ".git") continue;
        renameSync(join(aside, name), join(ws, name));
        moved.push(name);
      }
    } catch (e) {
      // Put everything back where it was, so no file is stranded in the aside folder.
      for (const name of moved) renameSync(join(ws, name), join(aside, name));
      rmSync(ws, { recursive: true, force: true });
      gitRaw(["worktree", "prune"], { gitDir: repo, okCodes: [128] });
      renameSync(aside, ws);
      throw e;
    }
    rmSync(aside, { recursive: true, force: true });
    git(["reset", "-q", "--mixed"], { cwd: ws });
  }

  /**
   * The game's workspace (a worktree on main) for the harness, merge queue,
   * live reload and playtests to edit. Made again when it was removed, and
   * repaired when the data volume moved.
   */
  workspace(id: string): string {
    if (!this.exists(id)) throw new NotFoundError(`no game ${id}`);
    const ws = this.workspaceDir(id);
    if (this.isWorkspace(id)) return ws;
    const repo = this.repoDir(id);
    if (existsSync(join(ws, ".git"))) {
      // Moved data volume: the absolute paths in the worktree link are stale.
      gitRaw(["worktree", "repair", ws], { gitDir: repo, okCodes: [1] });
      if (this.isWorkspace(id)) return ws;
      throw new Error(`${ws} is not a workspace of ${id}`);
    }
    this.attach(id);
    return ws;
  }

  /** Commits everything in the workspace (no-op when nothing changed). Returns main's commit. */
  commit(id: string, message: string, author: Author = STORE_AUTHOR): string {
    return this.commitIn(this.workspace(id), message, author);
  }

  private commitIn(dir: string, message: string, author: Author): string {
    stripNestedGit(dir);
    git(["add", "-A"], { cwd: dir, author });
    const dirty = git(["status", "--porcelain", "--ignore-submodules=all"], { cwd: dir }) !== "";
    const hasHead = gitRaw(["rev-parse", "--verify", "-q", "HEAD"], { cwd: dir, okCodes: [1, 128] }).code === 0;
    if (dirty || !hasHead) git(["commit", "-q", "--allow-empty", "-m", message.slice(0, 2000) || "Update"], { cwd: dir, author });
    return git(["rev-parse", "HEAD"], { cwd: dir });
  }

  /** Tags main's current commit as `version` (annotated). A version is never moved: tagging it twice fails. */
  tag(id: string, version: string, message = `Version ${version}`): Version {
    checkVersion(version);
    if (version === MAIN) throw new Error(`"${MAIN}" is not a version name`);
    if (!this.exists(id)) throw new NotFoundError(`no game ${id}`);
    const repo = this.repoDir(id);
    if (gitRaw(["rev-parse", "--verify", "-q", `refs/tags/${version}`], { gitDir: repo, okCodes: [1] }).code === 0) {
      throw new Error(`${id} already has version ${version}`);
    }
    git(["tag", "-a", "-m", message.slice(0, 2000), "--end-of-options", version, `refs/heads/${MAIN}`], { gitDir: repo });
    return this.listVersions(id).find((v) => v.version === version)!;
  }

  /** Versions (tags), oldest first. */
  listVersions(id: string): Version[] {
    if (!this.exists(id)) throw new NotFoundError(`no game ${id}`);
    const out = git(["for-each-ref", "--sort=creatordate", "--format=%(refname:strip=2)%00%(objectname)%00%(*objectname)%00%(creatordate:iso-strict)%00%(contents:subject)", "refs/tags"], {
      gitDir: this.repoDir(id),
    });
    if (!out) return [];
    return out.split("\n").map((line) => {
      const [version, obj, peeled, date, message] = line.split("\0");
      return { version, commit: peeled || obj, date, message };
    });
  }

  /** The commit a version (a tag, or "main") points at. */
  resolve(id: string, version: string = MAIN): string {
    if (!this.exists(id)) throw new NotFoundError(`no game ${id}`);
    const ref = version === MAIN ? `refs/heads/${MAIN}` : `refs/tags/${checkVersion(version)}`;
    const r = gitRaw(["rev-parse", "--verify", "-q", "--end-of-options", `${ref}^{commit}`], { gitDir: this.repoDir(id), okCodes: [1, 128] });
    if (r.code !== 0) throw new NotFoundError(`${id} has no version ${version}`);
    return r.stdout.toString("utf8").trim();
  }

  /** A file's bytes at a version (default: main's last commit). */
  read(id: string, path: string, version: string = MAIN): Buffer {
    checkRepoPath(path);
    const commit = this.resolve(id, version);
    const r = gitRaw(["cat-file", "blob", `${commit}:${path}`], { gitDir: this.repoDir(id), okCodes: [128] });
    if (r.code !== 0) throw new NotFoundError(`${id}@${version} has no file ${path}`);
    return r.stdout;
  }

  /**
   * T-97: one version's files for many reads (publish checks scan every file).
   * `read` and `files` each cost two git processes; a snapshot resolves the
   * commit once, lists the tree once and reads every blob up to `batchMax`
   * bytes in one `git cat-file --batch`, so a scan of a few hundred files is
   * three processes instead of several hundred (58 s of a blocked event loop
   * on a busy 4-core runner, measured). Bigger blobs are read one by one, on
   * demand. `read` returns undefined for a path the version does not have.
   * Small blobs are read in calls of at most `batchBytes` (32 MiB), so a big
   * game never needs one giant buffer.
   */
  snapshot(
    id: string,
    version: string = MAIN,
    o: { batchMax?: number; batchBytes?: number } = {},
  ): { commit: string; files: string[]; read: (path: string) => Buffer | undefined; stats: { batches: number; single: number } } {
    const commit = this.resolve(id, version);
    const gitDir = this.repoDir(id);
    const batchMax = o.batchMax ?? 2 * 1024 * 1024;
    // One cat-file call reads at most this many bytes of blobs (a big game takes a few calls, never one giant buffer).
    const batchBytes = Math.max(o.batchBytes ?? 32 * 1024 * 1024, batchMax);
    const stats = { batches: 0, single: 0 };
    const blobs = new Map<string, { oid: string; size: number }>();
    const tree = gitRaw(["ls-tree", "-r", "-l", "-z", commit], { gitDir }).stdout.toString("utf8");
    for (const entry of tree.split("\0")) {
      const tab = entry.indexOf("\t");
      if (tab < 0) continue;
      const [, type, oid, size] = entry.slice(0, tab).split(/\s+/);
      if (type === "blob" && oid) blobs.set(entry.slice(tab + 1), { oid, size: Number(size) });
    }
    let cache: Map<string, Buffer> | undefined;
    const load = (): Map<string, Buffer> => {
      const m = new Map<string, Buffer>();
      const small = new Map<string, number>();
      for (const b of blobs.values()) if (b.size <= batchMax) small.set(b.oid, b.size);
      const groups: { oids: string[]; bytes: number }[] = [];
      for (const [oid, size] of small) {
        const g = groups.at(-1);
        if (g && g.bytes + size <= batchBytes) {
          g.oids.push(oid);
          g.bytes += size;
        } else groups.push({ oids: [oid], bytes: size });
      }
      for (const g of groups) {
        stats.batches++;
        const out = gitRaw(["cat-file", "--batch"], { gitDir, input: g.oids.join("\n") + "\n", maxBuffer: g.bytes + g.oids.length * 128 + 1024 }).stdout;
        // Each object: "<oid> <type> <size>\n<content>\n"; a missing one: "<oid> missing\n".
        let at = 0;
        while (at < out.length) {
          const nl = out.indexOf(0x0a, at);
          if (nl < 0) break;
          const [oid, type, size] = out.subarray(at, nl).toString("utf8").split(" ");
          if (type === "missing" || size === undefined) {
            at = nl + 1;
            continue;
          }
          const n = Number(size);
          m.set(oid!, out.subarray(nl + 1, nl + 1 + n));
          at = nl + 1 + n + 1;
        }
      }
      return m;
    };
    const read = (path: string): Buffer | undefined => {
      const b = blobs.get(path);
      if (!b) return undefined;
      if (b.size <= batchMax) return (cache ??= load()).get(b.oid);
      stats.single++;
      return gitRaw(["cat-file", "blob", b.oid], { gitDir }).stdout;
    };
    return { commit, files: [...blobs.keys()], read, stats };
  }

  /** Every file path at a version. */
  files(id: string, version: string = MAIN): string[] {
    const commit = this.resolve(id, version);
    const out = git(["ls-tree", "-r", "-z", "--name-only", commit], { gitDir: this.repoDir(id) });
    return out.split("\0").filter(Boolean);
  }

  /**
   * A folder with the game at a version, for a world server: "main" is the
   * workspace; a tag gets a read-only checkout under .versions/ (made once).
   */
  checkout(id: string, version: string = MAIN): string {
    if (version === MAIN) return this.workspace(id);
    const commit = this.resolve(id, version);
    // Keyed by commit too: T-16 re-tags bp-v<n> after a rollback, and a world may still run the old checkout.
    const dir = join(this.root, ".versions", checkGameId(id), `${checkVersion(version)}-${commit.slice(0, 12)}`);
    if (existsSync(join(dir, ".git"))) return dir;
    mkdirSync(dirname(dir), { recursive: true });
    git(["worktree", "prune"], { gitDir: this.repoDir(id) });
    git(["worktree", "add", "-q", "--detach", dir, commit], { gitDir: this.repoDir(id) });
    return dir;
  }

  /**
   * Soft delete: the repo, workspace and checkouts move to .trash/ (kept for
   * an admin to restore); the id reads as missing from then on and can be
   * reused. Builds in the object store stay.
   */
  delete(id: string): string {
    const m = this.meta(id);
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const dest = join(this.root, ".trash", `${id}-${stamp}`);
    mkdirSync(dest, { recursive: true });
    this.writeMeta({ ...m, deletedAt: new Date().toISOString() });
    const repo = this.repoDir(id);
    const versions = join(this.root, ".versions", id);
    if (existsSync(versions)) renameSync(versions, join(dest, "versions"));
    if (existsSync(this.workspaceDir(id))) renameSync(this.workspaceDir(id), join(dest, "workspace"));
    renameSync(repo, join(dest, `${id}.git`));
    gitRaw(["worktree", "prune"], { gitDir: join(dest, `${id}.git`), okCodes: [128] });
    return dest;
  }

  /** Soft-deleted games, newest last. */
  trash(): { id: string; dir: string; deletedAt?: string }[] {
    const t = join(this.root, ".trash");
    if (!existsSync(t)) return [];
    return readdirSync(t)
      .sort()
      .map((name) => {
        const dir = join(t, name);
        const repo = readdirSync(dir).find((n) => n.endsWith(".git"));
        const meta = repo && existsSync(join(dir, repo, "buildparty.json")) ? (JSON.parse(readFileSync(join(dir, repo, "buildparty.json"), "utf8")) as GameMeta) : undefined;
        return { id: repo ? repo.slice(0, -4) : name, dir, deletedAt: meta?.deletedAt };
      });
  }

  // ------------------------------------------------------------------ builds

  private buildPrefix(id: string, version: string): string {
    return `games/${checkGameId(id)}/builds/${version === MAIN ? MAIN : checkVersion(version)}/`;
  }

  /** Stores a web build (every file under `dir`) for a version in the object store. Returns the file count. */
  async saveBuild(id: string, version: string, dir: string): Promise<number> {
    if (!this.objects) throw new Error("no object store configured");
    if (!this.exists(id)) throw new NotFoundError(`no game ${id}`);
    const prefix = this.buildPrefix(id, version);
    const files = walk(dir);
    for (const f of files) await this.objects.put(prefix + f, readFileSync(join(dir, f)));
    await this.objects.put(prefix + ".complete", Buffer.from(JSON.stringify({ files, at: new Date().toISOString() })));
    return files.length;
  }

  /** The files of a stored web build (empty when there is none or it was not finished). */
  async buildFiles(id: string, version: string): Promise<string[]> {
    if (!this.objects) return [];
    const done = await this.objects.get(this.buildPrefix(id, version) + ".complete");
    if (!done) return [];
    return (JSON.parse(done.toString("utf8")) as { files: string[] }).files;
  }

  /** One file of a stored web build. */
  async buildFile(id: string, version: string, file: string): Promise<Buffer | undefined> {
    if (!this.objects) return undefined;
    return this.objects.get(this.buildPrefix(id, version) + checkRepoPath(file));
  }
}

function walk(root: string): string[] {
  const out: string[] = [];
  const rec = (d: string) => {
    for (const n of readdirSync(d)) {
      const abs = join(d, n);
      const st = statSync(abs);
      if (st.isDirectory()) rec(abs);
      else if (st.isFile()) out.push(relative(root, abs).split(sep).join("/"));
    }
  };
  rec(root);
  return out.sort();
}

/**
 * Removes every `.git` below the top level of a game folder (any case). A
 * nested repo is never part of a game, and git would read its config (which
 * can name commands) while adding the folder.
 */
export function stripNestedGit(root: string): string[] {
  const removed: string[] = [];
  const walk = (d: string, depth: number) => {
    for (const n of readdirSync(d)) {
      const abs = join(d, n);
      if (n.toLowerCase() === ".git") {
        if (depth > 0) {
          rmSync(abs, { recursive: true, force: true });
          removed.push(relative(root, abs));
        }
        continue;
      }
      let st;
      try {
        st = lstatSync(abs);
      } catch {
        continue;
      }
      if (st.isDirectory() && n !== ".godot") walk(abs, depth + 1);
    }
  };
  walk(root, 0);
  return removed;
}

/** Adds the default ignore lines to <dir>/.gitignore when missing. */
export function ensureIgnore(dir: string): void {
  const f = join(dir, ".gitignore");
  const have = existsSync(f) ? readFileSync(f, "utf8") : "";
  const lines = have.split("\n");
  const missing = DEFAULT_IGNORE.filter((l) => !lines.includes(l));
  if (missing.length) writeFileSync(f, (have && !have.endsWith("\n") ? have + "\n" : have) + missing.join("\n") + "\n");
}
