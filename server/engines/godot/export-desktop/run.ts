/**
 * T-45: the one process a desktop export starts, `godot --headless --path
 * <copy> --export-release <preset> <file>`, with the same isolation as the
 * Web export (server/engines/godot/webexport.ts): a minimal environment from
 * godotEnv (no server secrets, its own home), its own user and PID namespace
 * with every capability dropped where the host allows it, `prlimit` CPU and
 * file-size caps, its own process group killed on timeout.
 *
 * When T-26c's sandbox (server/sandbox runGodot) lands on main, this spawn
 * becomes `runGodot("export", ...)`, like the Web export's.
 */
import { spawn, spawnSync } from "node:child_process";
import { exportIsolated } from "../webexport.ts";

const HAS_PRLIMIT = spawnSync("prlimit", ["--version"], { stdio: "ignore" }).status === 0;
const UNSHARE = ["unshare", "--user", "--map-root-user", "--pid", "--fork", "--mount-proc", "--", "setpriv", "--bounding-set=-all", "--inh-caps=-all", "--"];

export interface RunResult {
  code: number | null;
  /** The last 200 KB of Godot's output. */
  text: string;
}

/** Runs Godot once for an export; never throws (a failed start is code -1). */
export function runGodotExport(godot: string, args: string[], o: { env: Record<string, string>; timeoutMs: number; log?: (l: string) => void }): Promise<RunResult> {
  // A universal macOS build writes ~200 MB; 2 GB covers every file one export writes.
  const capped = HAS_PRLIMIT ? ["prlimit", "--cpu=900", `--fsize=${2 * 1024 ** 3}`, "--", godot, ...args] : [godot, ...args];
  const isolated = exportIsolated();
  if (!isolated) o.log?.("WARNING: desktop exports run without a private PID namespace (unshare refused): game code can read the server's process");
  const [cmd, ...argv] = isolated ? [...UNSHARE, ...capped] : capped;
  let text = "";
  return new Promise<RunResult>((done) => {
    const child = spawn(cmd!, argv, { stdio: ["ignore", "pipe", "pipe"], env: o.env, detached: true });
    const killAll = () => {
      try {
        process.kill(-child.pid!, "SIGKILL");
      } catch {
        /* gone */
      }
    };
    child.stdout.on("data", (d) => (text = (text + d).slice(-200_000)));
    child.stderr.on("data", (d) => (text = (text + d).slice(-200_000)));
    let settled = false;
    const finish = (c: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      killAll();
      child.stdout.destroy();
      child.stderr.destroy();
      done({ code: c, text });
    };
    const timer = setTimeout(() => {
      text += "\n(killed: the export took too long)";
      killAll();
      setTimeout(() => finish(null), 2_000);
    }, o.timeoutMs);
    child.on("exit", (c) => setTimeout(() => finish(c), 500));
    child.on("close", (c) => finish(c));
    child.on("error", (e) => {
      text += `\n${e.message}`;
      finish(-1);
    });
  });
}
