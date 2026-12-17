/**
 * A small, safe wrapper around the git CLI (T-28).
 *
 * - No shell: git runs through spawnSync with an argument array, so a game id,
 *   version or path is never parsed by a shell.
 * - Names that reach git as refs or paths are checked first (`checkGameId`,
 *   `checkVersion`, `checkRepoPath`), and option parsing ends before them
 *   (`--end-of-options` / `--`), so a value can never turn into a flag.
 * - The user's and system git config, hooks and credential helpers are off:
 *   the store behaves the same on every machine and runs no game code.
 * - GIT_* variables from the parent process are dropped (a stray GIT_DIR
 *   would point every call at another repo).
 */
import { spawn, spawnSync } from "node:child_process";

export class GitError extends Error {
  constructor(
    readonly args: string[],
    readonly code: number | null,
    readonly stderr: string,
  ) {
    super(`git ${args.filter((a) => !a.startsWith("user.")).join(" ")} failed (${code}): ${stderr.trim().split("\n").slice(-3).join(" / ")}`);
  }
}

/** Identity for commits the store makes. */
export interface Author {
  name: string;
  email: string;
}

export const STORE_AUTHOR: Author = { name: "BuildParty", email: "games@buildparty.invalid" };

function cleanEnv(author: Author, indexFile?: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(process.env)) if (!k.startsWith("GIT_")) env[k] = v;
  return {
    ...env,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_TERMINAL_PROMPT: "0",
    GIT_AUTHOR_NAME: author.name,
    GIT_AUTHOR_EMAIL: author.email,
    GIT_COMMITTER_NAME: STORE_AUTHOR.name,
    GIT_COMMITTER_EMAIL: STORE_AUTHOR.email,
    LC_ALL: "C",
    ...(indexFile ? { GIT_INDEX_FILE: indexFile } : {}),
  };
}

const BASE_FLAGS = [
  // Nothing in a game's tree or a repo's own config may run a command: no fsmonitor, no
  // submodule recursion (a nested repo's config is never read), no pager, no external diff.
  "-c", "core.fsmonitor=false", "-c", "submodule.recurse=false", "-c", "diff.ignoreSubmodules=all", "-c", "status.submoduleSummary=false",
  "-c", "core.pager=cat", "-c", "diff.external=", "-c", "core.sshCommand=false", "-c", "protocol.allow=never", "-c", "protocol.file.allow=always",
  "-c", "core.hooksPath=/dev/null", "-c", "credential.helper=", "-c", "safe.directory=*", "-c", "core.quotePath=false", "-c", "advice.detachedHead=false"];

export interface GitOptions {
  /** Working directory (a worktree) or undefined with gitDir. */
  cwd?: string;
  /** --git-dir for bare repos. */
  gitDir?: string;
  /** --work-tree, with gitDir. */
  workTree?: string;
  author?: Author;
  /** Exit codes that are not an error (e.g. 1 for "no match"). */
  okCodes?: number[];
  input?: string | Buffer;
  /** A temporary index file (GIT_INDEX_FILE), so a bare repo never keeps one. */
  indexFile?: string;
  /** Extra environment (only GIT_AUTHOR_DATE / GIT_COMMITTER_DATE are passed through). */
  dates?: { author?: string; committer?: string };
  /** Max bytes of stdout (default 256 MiB: exports and reads go through here). */
  maxBuffer?: number;
}

export interface GitResult {
  code: number;
  stdout: Buffer;
  stderr: string;
}

/** Runs git with an argument array; throws GitError on a non-zero exit (unless in okCodes). */
export function gitRaw(args: string[], o: GitOptions = {}): GitResult {
  const pre = [...BASE_FLAGS];
  if (o.gitDir) pre.push(`--git-dir=${o.gitDir}`);
  if (o.workTree) pre.push(`--work-tree=${o.workTree}`);
  const full = [...pre, ...args];
  const r = spawnSync("git", full, {
    cwd: o.cwd ?? o.gitDir ?? process.cwd(),
    env: {
      ...cleanEnv(o.author ?? STORE_AUTHOR, o.indexFile),
      ...(o.dates?.author ? { GIT_AUTHOR_DATE: o.dates.author } : {}),
      ...(o.dates?.committer ? { GIT_COMMITTER_DATE: o.dates.committer } : {}),
    },
    input: o.input,
    maxBuffer: o.maxBuffer ?? 256 * 1024 * 1024,
    shell: false,
  });
  if (r.error) throw r.error;
  const code = r.status ?? -1;
  const res = { code, stdout: r.stdout as Buffer, stderr: (r.stderr as Buffer).toString("utf8") };
  if (code !== 0 && !(o.okCodes ?? []).includes(code)) throw new GitError(args, r.status, res.stderr);
  return res;
}

/** gitRaw without blocking the event loop (exports of big games). Same flags and checks. */
export function gitRawAsync(args: string[], o: GitOptions = {}): Promise<GitResult> {
  const pre = [...BASE_FLAGS];
  if (o.gitDir) pre.push(`--git-dir=${o.gitDir}`);
  if (o.workTree) pre.push(`--work-tree=${o.workTree}`);
  const max = o.maxBuffer ?? 256 * 1024 * 1024;
  return new Promise((resolveP, reject) => {
    const child = spawn("git", [...pre, ...args], { cwd: o.cwd ?? o.gitDir ?? process.cwd(), env: cleanEnv(o.author ?? STORE_AUTHOR, o.indexFile), shell: false, stdio: ["ignore", "pipe", "pipe"] });
    const out: Buffer[] = [];
    let size = 0;
    let err = "";
    child.stdout.on("data", (b: Buffer) => {
      size += b.length;
      if (size > max) child.kill("SIGKILL");
      else out.push(b);
    });
    child.stderr.on("data", (b: Buffer) => (err = (err + b.toString("utf8")).slice(-8000)));
    child.on("error", reject);
    child.on("close", (code) => {
      if (size > max) return reject(new GitError(args, code, `output over ${max} bytes`));
      const res = { code: code ?? -1, stdout: Buffer.concat(out), stderr: err };
      if (code !== 0 && !(o.okCodes ?? []).includes(code ?? -1)) return reject(new GitError(args, code, err));
      resolveP(res);
    });
  });
}

/** gitRaw, stdout as trimmed text. */
export function git(args: string[], o: GitOptions = {}): string {
  return gitRaw(args, o).stdout.toString("utf8").trim();
}

/** Game ids: lower-case slug, 1 to 63 chars, as party game slugs already are. */
export const GAME_ID = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
/** Versions (tags): letters, digits, dot, dash, underscore; never "..", never ".lock", never a leading dot or dash. */
export const VERSION = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,62})$/;

export function checkGameId(id: string): string {
  if (typeof id !== "string" || !GAME_ID.test(id)) throw new Error(`bad game id ${JSON.stringify(id)}`);
  return id;
}

export function checkVersion(v: string): string {
  if (typeof v !== "string" || !VERSION.test(v) || v.includes("..") || v.endsWith(".lock") || v.endsWith(".")) {
    throw new Error(`bad version ${JSON.stringify(v)}`);
  }
  return v;
}

/** A path inside a game: relative, forward slashes, no "..", no leading "/", no NUL, not inside .git. */
export function checkRepoPath(p: string): string {
  if (typeof p !== "string" || p === "" || p.length > 1024 || p.includes("\0") || p.includes("\\")) throw new Error(`bad path ${JSON.stringify(p)}`);
  const parts = p.split("/");
  if (p.startsWith("/") || parts.some((s) => s === "" || s === "." || s === "..") || parts[0] === ".git") throw new Error(`bad path ${JSON.stringify(p)}`);
  return p;
}
