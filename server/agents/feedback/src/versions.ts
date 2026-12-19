// Game versions in git (T-16): every game folder is its own git repo
// (CLAUDE.md: "Games are git repos with a .buildparty/ folder"). A playtest
// freezes the current files as a commit plus an annotated tag `bp-v<n>`; a
// rollback is a new commit that reverts everything after a tag, so history
// is kept and a rollback can itself be rolled back.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** Files that never belong in a version: Godot's import cache and editor state. */
/** T-54b: and the harness's failure memory (`.buildparty/attempts/`), which holds worker-written text. */
export const IGNORED = [".godot/", "*.import.tmp", ".DS_Store", ".buildparty/attempts/"];

const ENV = {
  GIT_AUTHOR_NAME: "BuildParty",
  GIT_AUTHOR_EMAIL: "studio@buildparty.invalid",
  GIT_COMMITTER_NAME: "BuildParty",
  GIT_COMMITTER_EMAIL: "studio@buildparty.invalid",
  // Never read the server user's git config or hooks.
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_TERMINAL_PROMPT: "0",
};

export class GitError extends Error {}

export function git(cwd: string, args: string[], ok: number[] = [0]): string {
  const r = spawnSync("git", ["-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false", "-c", "tag.gpgsign=false", ...args], {
    cwd,
    env: { ...process.env, ...ENV },
    encoding: "utf8",
  });
  if (r.error) throw new GitError(`git ${args[0]}: ${r.error.message}`);
  if (!ok.includes(r.status ?? -1)) throw new GitError(`git ${args.join(" ")} exited ${r.status}: ${(r.stderr || r.stdout).trim().slice(-800)}`);
  return r.stdout.trim();
}

export const tagFor = (n: number) => `bp-v${n}`;

export interface Frozen {
  tag: string;
  commit: string;
}

/** Makes `gameDir` a git repo of its own (once) with an ignore list. */
export function ensureRepo(gameDir: string): void {
  if (!existsSync(join(gameDir, ".git"))) git(gameDir, ["init", "-q", "-b", "main"]);
  const ignore = join(gameDir, ".gitignore");
  const have = existsSync(ignore) ? readFileSync(ignore, "utf8") : "";
  const missing = IGNORED.filter((l) => !have.split("\n").includes(l));
  if (missing.length) writeFileSync(ignore, `${have}${have && !have.endsWith("\n") ? "\n" : ""}${missing.join("\n")}\n`);
}

/** Commits whatever changed (if anything); returns HEAD. */
function commitAll(gameDir: string, message: string): string {
  git(gameDir, ["add", "-A"]);
  const dirty = git(gameDir, ["status", "--porcelain"]);
  const hasHead = spawnSync("git", ["rev-parse", "--verify", "-q", "HEAD"], { cwd: gameDir, env: { ...process.env, ...ENV } }).status === 0;
  if (dirty || !hasHead) git(gameDir, ["commit", "-q", "--allow-empty", "-m", message]);
  return git(gameDir, ["rev-parse", "HEAD"]);
}

/** Freezes the game's current files as version n: a commit and the tag `bp-v<n>`. */
export function freeze(gameDir: string, n: number, message = `Version ${n}`): Frozen {
  ensureRepo(gameDir);
  const commit = commitAll(gameDir, message);
  const tag = tagFor(n);
  git(gameDir, ["tag", "-a", "-f", tag, "-m", message, commit]);
  return { tag, commit };
}

/** The commit a tag points at. */
export function commitOf(gameDir: string, tag: string): string {
  return git(gameDir, ["rev-list", "-n", "1", tag]);
}

/**
 * Rolls the game back to a tag: uncommitted work is committed first (so it
 * can be recovered), then every commit after the tag is reverted in one new
 * commit (`git revert --no-commit <tag>..HEAD`). If the revert cannot apply
 * (merges, conflicts), the tag's tree is restored instead, also as one new
 * commit. Either way the files equal the tag's and history is kept.
 */
export function rollback(gameDir: string, tag: string, message: string): { commit: string; how: "revert" | "restore" | "none" } {
  ensureRepo(gameDir);
  commitAll(gameDir, `Work in progress before ${message}`);
  const target = commitOf(gameDir, tag);
  const head = git(gameDir, ["rev-parse", "HEAD"]);
  if (head === target || git(gameDir, ["diff", "--name-only", target, "HEAD"]) === "") return { commit: head, how: "none" };
  let how: "revert" | "restore" = "revert";
  const r = spawnSync("git", ["-c", "core.hooksPath=/dev/null", "revert", "--no-commit", `${target}..HEAD`], { cwd: gameDir, env: { ...process.env, ...ENV }, encoding: "utf8" });
  if (r.status !== 0 || git(gameDir, ["diff", "--name-only", target]) !== "") {
    spawnSync("git", ["revert", "--abort"], { cwd: gameDir, env: { ...process.env, ...ENV } });
    git(gameDir, ["reset", "-q", "--hard", "HEAD"]);
    git(gameDir, ["restore", `--source=${target}`, "--staged", "--worktree", ":/"]);
    how = "restore";
  }
  git(gameDir, ["clean", "-q", "-fd"]);
  git(gameDir, ["commit", "-q", "--allow-empty", "-m", message]);
  return { commit: git(gameDir, ["rev-parse", "HEAD"]), how };
}
