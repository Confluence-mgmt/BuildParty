/**
 * T-26b lint: every place the server code starts Godot must give it the
 * allowlisted env from godotEnv() (server/sandbox/src/godot-env.ts). Node's
 * spawn and execFile pass the whole process.env when no env is given, so both
 * a missing env and one built from process.env fail.
 * T-26c: and no server code starts Godot itself any more: every run of party
 * code goes through runGodot() (server/sandbox), its own uid and namespaces.
 * A spawn of Godot anywhere but server/sandbox/src is a finding, whatever its env.
 *
 * A Godot spawn is a spawn/execFile call (sync or not) whose command mentions
 * godot (a variable, `this.o.godot`, ...) or is a launch spec's `spec.cmd`,
 * and, in a file whose code mentions Godot at all, any spawn whose command is
 * not a string literal (a wrapper such as `[cmd, ...argv] = [...UNSHARE,
 * "prlimit", godot, ...]` hides Godot behind a plain variable; T-33's export
 * did exactly that).
 * Shell scripts that only install Godot (install-godot.sh) run no party code
 * and are skipped. Godot runs through the harness's ProcessSandbox
 * (runSandboxed) are not spawn calls: the sandbox builds its own clean env.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

export interface SpawnFinding {
  file: string;
  line: number;
  call: string;
  problem: string;
}

const CALL = /\b(spawn|spawnSync|execFile|execFileSync|exec|execSync|fork)\s*\(/g;

/** The text between a call's parentheses (strings, templates and nesting respected). */
function argsAt(src: string, open: number): string {
  let depth = 0;
  let quote: string | null = null;
  for (let i = open; i < src.length; i++) {
    const c = src[i]!;
    if (quote) {
      if (c === "\\") i++;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") quote = c;
    else if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") {
      depth--;
      if (depth === 0) return src.slice(open + 1, i);
    }
  }
  return src.slice(open + 1);
}

/** The first top-level argument. */
function firstArg(args: string): string {
  let depth = 0;
  let quote: string | null = null;
  for (let i = 0; i < args.length; i++) {
    const c = args[i]!;
    if (quote) {
      if (c === "\\") i++;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") quote = c;
    else if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") depth--;
    else if (c === "," && depth === 0) return args.slice(0, i).trim();
  }
  return args.trim();
}

/**
 * Known spawns that are not party-app Godot launches, each with its reason.
 * studio.ts: the M1 studio pipeline's generic shell runner (CI only, runs our
 * check scripts); logged as T-26b follow-up 5 in PROGRESS.
 */
const KNOWN: Record<string, { cmd: string; why: string }> = {
  "server/e2e/src/studio.ts": { cmd: "cmd", why: "M1 studio shell runner, T-26b follow-up 5" },
};

function isGodotCommand(cmd: string): boolean {
  if (/install-godot|\.sh\b/.test(cmd)) return false;
  return /godot/i.test(cmd) || /^spec\.cmd$/.test(cmd);
}

/** Findings in one file's source text. */
export function lintSource(file: string, text: string): SpawnFinding[] {
  const out: SpawnFinding[] = [];
  // Comments (kept as blank lines, so line numbers stay right) are not calls.
  const src = text.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, " ")).replace(/^\s*\/\/.*$/gm, "");
  const mentionsGodot = /godot/i.test(src.replace(/(["'`])(?:\\.|(?!\1)[^\\])*\1/g, (q) => (/godot/i.test(q) && !/install-godot|\.sh\b/.test(q) ? "godot" : "")));
  for (const m of src.matchAll(CALL)) {
    const before = src.slice(Math.max(0, m.index! - 1), m.index!);
    if (before === "." && m[1] === "exec") continue; // regex.exec(...)
    const open = m.index! + m[0].length - 1;
    const args = argsAt(src, open);
    const cmd = firstArg(args);
    const literal = /^(["'`])[^"'`]*\1$/.test(cmd);
    const script = /install-godot|install-gut|\.sh\b/.test(cmd);
    if (!isGodotCommand(cmd) && !(mentionsGodot && !literal && !script)) continue;
    if (KNOWN[file] && cmd === KNOWN[file]!.cmd) continue;
    const line = src.slice(0, m.index!).split("\n").length;
    const call = `${m[1]}(${cmd}, ...)`;
    // T-26c: the launcher itself is the one place that may start Godot.
    if (LAUNCHER.test(file)) continue;
    if (/process\.env/.test(args)) out.push({ file, line, call, problem: "passes process.env to Godot (use runGodot() from server/sandbox with godotEnv())" });
    else out.push({ file, line, call, problem: "starts Godot directly, outside the sandbox (use runGodot() from server/sandbox)" });
  }
  // T-26c: runGodot gets its env from godotEnv(), never the app's.
  for (const m of LAUNCHER.test(file) ? [] : src.matchAll(/\brunGodot\s*\(/g)) {
    const args = argsAt(src, m.index! + m[0].length - 1);
    const line = src.slice(0, m.index!).split("\n").length;
    if (/process\.env/.test(args)) out.push({ file, line, call: "runGodot(...)", problem: "passes process.env to party code (use godotEnv())" });
    else if (!/\benv\b/.test(args)) out.push({ file, line, call: "runGodot(...)", problem: "runGodot without an env from godotEnv()" });
  }
  return out;
}

/** server/sandbox/src: the launcher (run.ts, the supervisor) starts the jail, and so Godot. */
const LAUNCHER = /^server\/sandbox\/src\//;

function tsFiles(dir: string, out: string[] = []): string[] {
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    if (ent.name === "node_modules" || ent.name.startsWith(".")) continue;
    const p = join(dir, ent.name);
    if (ent.isDirectory()) tsFiles(p, out);
    else if (/\.(ts|mts|mjs|js)$/.test(ent.name) && !ent.name.endsWith(".d.ts")) out.push(p);
  }
  return out;
}

/** Every server source file (server/<pkg>/src and server/agents/<pkg>/src). */
export function lintServer(repo: string): SpawnFinding[] {
  const roots: string[] = [];
  const server = join(repo, "server");
  for (const pkg of readdirSync(server, { withFileTypes: true })) {
    if (!pkg.isDirectory()) continue;
    if (pkg.name === "agents") {
      for (const a of readdirSync(join(server, "agents"), { withFileTypes: true })) if (a.isDirectory()) roots.push(join(server, "agents", a.name, "src"));
    } else roots.push(join(server, pkg.name, "src"));
  }
  const findings: SpawnFinding[] = [];
  for (const root of roots) {
    let files: string[] = [];
    try {
      files = tsFiles(root);
    } catch {
      continue;
    }
    for (const f of files) findings.push(...lintSource(relative(repo, f), readFileSync(f, "utf8")));
  }
  return findings;
}
