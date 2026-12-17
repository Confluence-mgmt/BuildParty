/**
 * Migration into the game store (T-28).
 *
 * 1. `migrateFromMonorepo`: games the T-08 studio made inside the BuildParty
 *    repo (games/<slug>/ on studio/* branches, never merged to main). Each
 *    one's history under games/<slug> is replayed as its own commits (the
 *    same result as `git subtree split --prefix=games/<slug>`, without
 *    needing git-subtree), keeping authors, dates and messages, and becomes
 *    the game's `main` in <store>/<slug>.git.
 * 2. `adoptFolders`: party games the party server wrote as plain folders (or
 *    T-16 playtest repos) under its games folder become store workspaces in
 *    place, history and tags kept.
 *
 * Both are safe to run again: games already in the store are skipped.
 */
import { existsSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { checkGameId, git, gitRaw, GAME_ID } from "./git.ts";
import type { GameStore } from "./store.ts";

/** Folders under games/ that belong to BuildParty itself, never migrated. */
export const KEEP_IN_REPO = new Set(["_kits", "_shared", "smoke", "mp-smoke"]);

export interface MigrateItem {
  ref: string;
  slug: string;
  id: string;
  status: "migrated" | "skipped" | "failed";
  commits?: number;
  detail?: string;
}

export interface MonorepoOptions {
  /** The BuildParty clone (a work tree or a bare repo). */
  repo: string;
  /** Refs to read, e.g. refs/remotes/origin/studio/crate-doors-4-50047031291. Default: every refs/remotes/origin/studio/* and refs/heads/studio/*. */
  refs?: string[];
  /** Folder name under games/ that are BuildParty's own (default KEEP_IN_REPO). */
  keep?: Set<string>;
  /** Only report what would happen. */
  dryRun?: boolean;
}

/** studio/<slug>-<run id> -> run id, for a game id that is already taken. */
function runIdOf(ref: string): string | undefined {
  return /-(\d{6,})$/.exec(ref)?.[1];
}

export function studioRefs(repo: string): string[] {
  const out = git(["for-each-ref", "--format=%(refname)", "refs/remotes/origin/studio/", "refs/heads/studio/"], { cwd: repo });
  return out ? out.split("\n").sort() : [];
}

/** games/<slug> folders a ref has that main does not (or that differ from main). */
export function gameFoldersOn(repo: string, ref: string, keep = KEEP_IN_REPO): string[] {
  const out = gitRaw(["ls-tree", "-d", "--name-only", "--end-of-options", ref, "games/"], { cwd: repo, okCodes: [128] }).stdout.toString().trim();
  return out
    .split("\n")
    .filter(Boolean)
    .map((p) => p.slice("games/".length))
    .filter((s) => !keep.has(s) && GAME_ID.test(s));
}

/**
 * Replays the history of games/<slug> on `ref` as standalone commits (tree =
 * that folder) and returns the last one's id, or undefined when the folder
 * was never there.
 */
export function splitFolder(repo: string, ref: string, prefix: string): { head?: string; commits: number } {
  const list = git(["rev-list", "--reverse", "--topo-order", "--end-of-options", ref, "--", prefix], { cwd: repo });
  let parent: string | undefined;
  let count = 0;
  let lastTree: string | undefined;
  for (const c of list.split("\n").filter(Boolean)) {
    const t = gitRaw(["rev-parse", "--verify", "-q", `${c}:${prefix}`], { cwd: repo, okCodes: [1, 128] });
    if (t.code !== 0) continue; // folder deleted in this commit
    const tree = t.stdout.toString().trim();
    if (tree === lastTree) continue;
    const [an, ae, ad, cd] = git(["show", "-s", "--format=%an%x00%ae%x00%aI%x00%cI", c], { cwd: repo }).split("\0");
    const message = gitRaw(["show", "-s", "--format=%B", c], { cwd: repo }).stdout.toString();
    parent = git(["commit-tree", tree, ...(parent ? ["-p", parent] : []), "-m", `${message.trim()}\n\nMoved from BuildParty ${c.slice(0, 12)}:${prefix}`], {
      cwd: repo,
      author: { name: an, email: ae },
      dates: { author: ad, committer: cd },
    });
    lastTree = tree;
    count++;
  }
  return { head: parent, commits: count };
}

function kitOf(repo: string, ref: string, prefix: string): { name: string; source?: string } | undefined {
  const r = gitRaw(["show", `${ref}:${prefix}/.buildparty/plan.json`], { cwd: repo, okCodes: [128] });
  if (r.code !== 0) return undefined;
  try {
    const plan = JSON.parse(r.stdout.toString()) as { kit?: { slug?: string; name?: string } };
    const name = plan.kit?.slug ?? plan.kit?.name;
    return name ? { name, source: `vendor/summer/templates/${name}` } : undefined;
  } catch {
    return undefined;
  }
}

export function migrateFromMonorepo(store: GameStore, o: MonorepoOptions): MigrateItem[] {
  const repo = resolve(o.repo);
  const refs = o.refs ?? studioRefs(repo);
  const out: MigrateItem[] = [];
  for (const ref of refs) {
    for (const slug of gameFoldersOn(repo, ref, o.keep)) {
      const prefix = `games/${slug}`;
      let id = slug;
      const item: MigrateItem = { ref, slug, id, status: "skipped" };
      try {
        const split = splitFolder(repo, ref, prefix);
        if (!split.head) {
          out.push({ ...item, detail: "folder has no history" });
          continue;
        }
        if (store.exists(id)) {
          // The same history already there (a re-run: the replay is deterministic) is skipped; a different game with the same slug gets the run id.
          if (store.resolve(id) === split.head) {
            out.push({ ...item, detail: "already in the store" });
            continue;
          }
          const run = runIdOf(ref);
          if (!run) {
            out.push({ ...item, status: "failed", detail: `${id} is taken by another game` });
            continue;
          }
          id = checkGameId(`${slug}-r${run}`.slice(0, 63).replace(/-+$/, ""));
          if (store.exists(id)) {
            out.push({ ...item, id, detail: "already in the store" });
            continue;
          }
        }
        if (o.dryRun) {
          out.push({ ...item, id, status: "migrated", commits: split.commits, detail: "dry run" });
          continue;
        }
        const tmpRef = `refs/buildparty-migrate/${id}`;
        git(["update-ref", tmpRef, split.head], { cwd: repo });
        try {
          store.importRef(id, gitDirOf(repo), tmpRef, { origin: "migrated", kit: kitOf(repo, ref, prefix), credits: [] });
        } finally {
          git(["update-ref", "-d", tmpRef], { cwd: repo });
        }
        out.push({ ...item, id, status: "migrated", commits: split.commits });
      } catch (e) {
        out.push({ ...item, id, status: "failed", detail: (e as Error).message });
      }
    }
  }
  return out;
}

function gitDirOf(repo: string): string {
  return resolve(repo, git(["rev-parse", "--git-dir"], { cwd: repo }));
}

/**
 * Every game folder directly under the store's root that is not yet a store
 * workspace becomes one (in place, nothing lost). Returns what it did.
 */
export function adoptFolders(store: GameStore): MigrateItem[] {
  const out: MigrateItem[] = [];
  for (const name of readdirSync(store.root).sort()) {
    const dir = join(store.root, name);
    if (name.startsWith(".") || name.endsWith(".git") || !GAME_ID.test(name)) continue;
    if (!statSync(dir).isDirectory() || !existsSync(join(dir, "project.godot"))) continue;
    const item: MigrateItem = { ref: dir, slug: name, id: name, status: "skipped" };
    try {
      if (store.exists(name)) {
        if (!store.isWorkspace(name)) store.workspace(name);
        out.push({ ...item, detail: "already in the store" });
        continue;
      }
      store.adopt(name, dir, { origin: "adopted" });
      out.push({ ...item, status: "migrated" });
    } catch (e) {
      out.push({ ...item, status: "failed", detail: (e as Error).message });
    }
  }
  return out;
}
