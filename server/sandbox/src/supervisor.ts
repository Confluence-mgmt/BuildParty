/**
 * T-26c: the image's root supervisor ("uid" mode, decision 0026c).
 *
 * The container starts as root only to run this; the entrypoint then drops
 * the app to the node user. The app asks over a Unix socket (only root and
 * the app's group can reach it) for runs of party code; the supervisor runs
 * each one inside jail.sh as a uid of its own (BP_SANDBOX_UID_BASE + slot,
 * group bpgame), never the app's, never root, and:
 *   - only for a command on its allowlist (BP_SANDBOX_COMMANDS, the image's Godot;
 *     kind "worker", the studio harness's tool processes (T-26e), may also run
 *     BP_SANDBOX_WORKER_COMMANDS: bash and python3);
 *   - read-only folders of a "worker" run may also sit under BP_SANDBOX_TOOL_ROOTS
 *     (the harness's scripts/ci and the Genex check script), never writable;
 *   - only with folders under its allowed roots (BP_SANDBOX_ROOTS); writable
 *     ones are handed to the run's uid (group: the app's, mode 2770) and
 *     handed back to the app, links and special files removed, when it ends;
 *   - with the watchdog (processes, memory) and the plan's rlimits;
 *   - killing every run of a connection that closes (the app went away).
 * Messages are JSON lines: spawn {id, plan, env} and kill {id, signal} in;
 * spawned, init, out {fd, data base64}, capped {why}, error, exit {code, signal, removed} out.
 *
 * Run with Node's own type stripping (no dependencies):
 *   node --experimental-strip-types server/sandbox/src/supervisor.ts
 * It probes the jail once at start and exits 1 when it cannot isolate.
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { chmodSync, chownSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmdirSync, rmSync } from "node:fs";
import { createServer, type Socket } from "node:net";
import { dirname, join } from "node:path";
import { checkPlan, chownTree, DEFAULT_LIMITS, jailArgv, egressRule, jailEnv, keepsTemplateLink, killRun, sweep, Watchdog, type JailPlan, type Watched } from "./core.ts";

const env = process.env;
/** The app's export templates folder: the only place a kept template link may point (T-26g, M2). */
const TEMPLATES = env.BP_SANDBOX_TEMPLATES || "/home/node/.local/share/godot/export_templates";
const SOCKET = env.BP_SANDBOX_SOCKET || "/run/bp-sandbox/supervisor.sock";
const APP_UID = Number(env.BP_APP_UID ?? 1000);
const APP_GID = Number(env.BP_APP_GID ?? 1000);
const GAME_GID = Number(env.BP_SANDBOX_GID ?? 61000);
const UID_BASE = Number(env.BP_SANDBOX_UID_BASE ?? 61000);
const SLOTS = Number(env.BP_SANDBOX_SLOTS ?? 256);
const COMMANDS = new Set((env.BP_SANDBOX_COMMANDS ?? env.GODOT ?? "").split(":").filter(Boolean).map((c) => realpathOr(c)));
const ROOTS = (env.BP_SANDBOX_ROOTS ?? "/data:/app/worlds:/tmp:/home/node/.cache/buildparty:/home/node/.local/share/godot").split(":").filter(Boolean).map((r) => realpathOr(r));
const JAIL_ROOTS = env.BP_SANDBOX_JAILS || "/run/bp-sandbox/roots";
const WORKER_COMMANDS = new Set((env.BP_SANDBOX_WORKER_COMMANDS ?? "/bin/bash:/usr/bin/python3").split(":").filter(Boolean).map((c) => realpathOr(c)));
const TOOL_ROOTS = (env.BP_SANDBOX_TOOL_ROOTS ?? "/app/scripts/ci:/app/vendor/genex/src/plugins/godot/scripts").split(":").filter(Boolean).map((r) => realpathOr(r));

function realpathOr(p: string): string {
  try {
    return realpathSync(p);
  } catch {
    return p;
  }
}

const log = (line: string) => console.error(`[sandbox-supervisor] ${line}`);
const under = (p: string, roots: string[]) => roots.some((r) => p === r || p.startsWith(`${r}/`));

interface Run {
  id: number;
  conn: Socket;
  plan: JailPlan;
  slot: number;
  child: ChildProcess;
  watched: Watched;
  root: string;
  timer?: NodeJS.Timeout;
  killedBy?: string;
}

// --- egress lock (T-26g, spot-check H2) ------------------------------------------

/**
 * Game servers keep the host network (players reach them through the app's
 * /play proxy on loopback). So that AI-written game code cannot open
 * connections of its own (the app's port, the metrics listener, other compose
 * services, Fly's private network, the internet), the supervisor adds one
 * OUTPUT rule per IP family at start: new outbound connections from every
 * sandbox uid are rejected. Replies on connections the app opened to a world
 * are not new, so they still flow. Without the rule, runs with a network are
 * refused, unless BP_SANDBOX_EGRESS=open outside production (dev hosts
 * without iptables or CAP_NET_ADMIN).
 */
/** IPv6 only when the kernel has it: without it there is nothing to lock (and ip6tables would fail). */
const families = () => (existsSync("/proc/net/if_inet6") ? ["iptables", "ip6tables"] : ["iptables"]);

/** Whether the rule is still there (checked again before every run with a network). */
function egressInPlace(): boolean {
  const rule = egressRule(UID_BASE, SLOTS);
  return families().every((bin) => spawnSync(bin, ["-w", "-C", ...rule], { stdio: "ignore", timeout: 3_000, env: jailEnv({}) }).status === 0);
}

function lockEgress(): string | undefined {
  const rule = egressRule(UID_BASE, SLOTS);
  for (const bin of families()) {
    // Short timeouts: this runs inside the socket handler, which stalls every live run while it waits.
    const opt = { encoding: "utf8" as const, timeout: 3_000, env: jailEnv({}) };
    const c = spawnSync(bin, ["-w", "-C", ...rule], opt);
    if (c.status === 0) continue;
    // Insert only when the rule is known to be missing (exit 1), never after a timeout: no duplicates.
    if (c.status !== 1) return `${bin} -C: ${(c.stderr || c.error?.message || `exit ${c.status}`).trim()}`;
    const r = spawnSync(bin, ["-w", "-I", rule[0]!, "1", ...rule.slice(1)], opt);
    if (r.status !== 0) return `${bin}: ${(r.stderr || r.error?.message || `exit ${r.status}`).trim()}`;
  }
  return undefined;
}

let egressLocked = false;
const egressOpenOk = () => env.BP_SANDBOX_EGRESS === "open" && env.NODE_ENV !== "production";

const used = new Set<number>();
const runs = new Set<Run>();
const watchdog = new Watchdog();

function slot(): number {
  for (let i = 1; i <= SLOTS; i++) if (!used.has(i)) return used.add(i), i;
  throw new Error(`all ${SLOTS} sandbox uids are in use`);
}

function send(conn: Socket, msg: object): void {
  if (!conn.destroyed) conn.write(`${JSON.stringify(msg)}\n`);
}

/** Refuses anything the app should never ask for (the app is less trusted than root). */
function vet(plan: JailPlan): void {
  checkPlan(plan);
  if (!plan.noNetwork && !egressOpenOk()) {
    // Checked again for every such run (worlds start rarely): a flushed OUTPUT chain, or a lock that
    // failed before (a busy xtables lock), is put back; only when that fails is this run refused.
    if (!egressLocked || !egressInPlace()) {
      const again = lockEgress();
      egressLocked = !again;
      log(again ? `egress lock missing and not restored (${again})` : "egress lock in place (restored)");
    }
    if (!egressLocked) throw new Error("runs with a network (game servers) are refused: the egress lock (iptables owner rule) is not in place");
  }
  const cmd = realpathOr(plan.cmd);
  const worker = plan.kind === "worker";
  if (!COMMANDS.has(cmd) && !(worker && WORKER_COMMANDS.has(cmd))) throw new Error(`command not allowed: ${plan.cmd}`);
  for (const b of plan.binds) {
    const p = realpathOr(b.path);
    if (p !== b.path) throw new Error(`bind must be a real path: ${b.path}`);
    const system = p === dirname(cmd) || p.startsWith(`${dirname(cmd)}/`);
    const tool = worker && !b.rw && under(p, TOOL_ROOTS);
    if (!under(p, ROOTS) && !system && !tool) throw new Error(`bind outside the allowed roots: ${p}`);
    if (b.rw && (system || under(p, TOOL_ROOTS))) throw new Error(`may not write the command's own folder or a tool folder: ${p}`);
  }
  if (plan.tmp !== undefined) {
    const p = realpathOr(plan.tmp);
    const system = p === dirname(cmd) || p.startsWith(`${dirname(cmd)}/`);
    if (p !== plan.tmp || !under(p, ROOTS) || under(p, TOOL_ROOTS) || system) throw new Error(`/tmp folder outside the allowed roots: ${plan.tmp}`);
  }
}

/** The folders a run may write: its rw binds and its /tmp folder (T-26e). */
function writable(plan: JailPlan): { path: string }[] {
  return [...plan.binds.filter((b) => b.rw), ...(plan.tmp ? [{ path: plan.tmp }] : [])];
}

function start(conn: Socket, id: number, plan: JailPlan, runEnv: Record<string, string>): void {
  vet(plan);
  if (runEnv === null || typeof runEnv !== "object" || Array.isArray(runEnv)) throw new Error("bad env");
  const spawnEnv = jailEnv(runEnv); // throws on a refused or bad name: the run is refused
  const n = slot();
  const uid = UID_BASE + n;
  for (const b of writable(plan)) chownTree(b.path, uid, APP_GID, true);
  mkdirSync(JAIL_ROOTS, { recursive: true, mode: 0o700 });
  const root = mkdtempSync(join(JAIL_ROOTS, "r-"));
  const argv = jailArgv(plan, { root, cred: `${uid}:${GAME_GID}`, userns: false });
  // T-26g (spot-check H1): unshare and jail.sh run as root with full capabilities, so they start with
  // the fixed PATH only; the run's variables travel renamed and jail.sh applies them after the uid drop.
  const child = spawn(argv[0]!, argv.slice(1), { env: spawnEnv, stdio: ["ignore", "pipe", "pipe"] });
  const run: Run = {
    id,
    conn,
    plan,
    slot: n,
    child,
    root,
    watched: {
      unsharePid: child.pid ?? 0,
      limits: plan.limits,
      onCap: (why) => {
        run.killedBy = why;
        send(conn, { op: "capped", id, why });
      },
      onInit: (pid) => send(conn, { op: "init", id, pid }),
    },
  };
  runs.add(run);
  for (const [fd, s] of [[1, child.stdout], [2, child.stderr]] as const) s?.on("data", (d: Buffer) => send(conn, { op: "out", id, fd, data: d.toString("base64") }));
  child.once("spawn", () => send(conn, { op: "spawned", id, pid: child.pid }));
  child.once("error", (err) => send(conn, { op: "error", id, message: err.message }));
  child.once("close", (code, signal) => finish(run, code, signal));
  if (child.pid) {
    watchdog.add(run.watched);
    watchdog.tick();
  }
  if (plan.limits.timeoutMs > 0) {
    run.timer = setTimeout(() => {
      run.killedBy = `ran longer than ${Math.round(plan.limits.timeoutMs / 1000)} s`;
      send(conn, { op: "capped", id, why: run.killedBy });
      killRun(run.watched);
    }, plan.limits.timeoutMs);
  }
}

function finish(run: Run, code: number | null, signal: NodeJS.Signals | null): void {
  if (!runs.delete(run)) return;
  if (run.timer) clearTimeout(run.timer);
  watchdog.remove(run.watched);
  // Anything of that uid still alive (it cannot be: the namespace died with its init) would keep files busy; then hand the folders back.
  const removed: string[] = [];
  let sweepFailed = false;
  for (const b of writable(run.plan)) {
    if (!existsSync(b.path)) continue;
    try {
      removed.push(...sweep(b.path, keepsTemplateLink(run.plan.kind) ? { templates: TEMPLATES } : {}).map((r) => `${b.path}/${r}`));
    } catch (e) {
      // Fail closed (T-26e): report the run as failed rather than hand back an unswept folder as good.
      sweepFailed = true;
      log(`run ${run.id}: ${(e as Error).message}`);
      send(run.conn, { op: "out", id: run.id, fd: 2, data: Buffer.from(`\n[sandbox] ${(e as Error).message}\n`).toString("base64") });
    }
    chownTree(b.path, APP_UID, APP_GID, false);
  }
  if (sweepFailed) {
    code = 70;
    signal = null;
  }
  try {
    rmdirSync(run.root);
  } catch {
    rmSync(run.root, { recursive: true, force: true });
  }
  used.delete(run.slot);
  send(run.conn, { op: "exit", id: run.id, code, signal, removed });
}

function kill(run: Run, signal: string): void {
  if (signal === "SIGKILL") return killRun(run.watched);
  // To the jail's init, which passes TERM, INT and HUP on to the command (unshare ignores them).
  const target = run.watched.reaper;
  if (!target) return killRun(run.watched);
  try {
    process.kill(target, signal === "SIGINT" || signal === "SIGHUP" || signal === "SIGQUIT" ? signal : "SIGTERM");
  } catch {
    /* gone */
  }
}

/** One run of /bin/true in a jail with a real uid switch: proves this host can isolate. */
function probe(): string | undefined {
  mkdirSync(JAIL_ROOTS, { recursive: true, mode: 0o700 });
  const root = mkdtempSync(join(JAIL_ROOTS, "probe-"));
  try {
    const plan: JailPlan = { kind: "import", cmd: "/bin/true", args: [], cwd: "/tmp", binds: [], noNetwork: true, limits: DEFAULT_LIMITS.import };
    const argv = jailArgv(plan, { root, cred: `${UID_BASE + SLOTS + 1}:${GAME_GID}`, userns: false });
    const r = spawnSync(argv[0]!, argv.slice(1), { encoding: "utf8", timeout: 20_000, env: jailEnv({}) });
    return r.status === 0 ? undefined : `${r.stderr || r.error?.message || `exit ${r.status}`}`.trim();
  } finally {
    try {
      rmdirSync(root);
    } catch {
      /* fine */
    }
  }
}

function main(): void {
  if (process.getuid?.() !== 0) {
    log("must run as root (it switches each run to its own uid)");
    process.exit(1);
  }
  if (!COMMANDS.size) {
    log("no commands allowed: set BP_SANDBOX_COMMANDS or GODOT");
    process.exit(1);
  }
  const bad = probe();
  if (bad) {
    log(`cannot isolate party code on this host: ${bad}`);
    log("give the container CAP_SYS_ADMIN and no AppArmor profile (docker-compose.yml), or run on a VM (Fly)");
    process.exit(1);
  }
  const lockFailed = lockEgress();
  if (!lockFailed) {
    egressLocked = true;
    log(`egress locked: everything but replies from uids ${UID_BASE + 1}-${UID_BASE + SLOTS + 1} is rejected`);
  } else if (egressOpenOk()) {
    log(`WARNING: no egress lock (${lockFailed}); BP_SANDBOX_EGRESS=open lets game servers open connections`);
  } else {
    log(`no egress lock (${lockFailed}): game servers will be refused; give the container CAP_NET_ADMIN and iptables`);
  }
  const dir = dirname(SOCKET);
  mkdirSync(dir, { recursive: true });
  chownSync(dir, 0, APP_GID);
  chmodSync(dir, 0o750);
  rmSync(SOCKET, { force: true });
  const server = createServer((conn) => {
    let buf = "";
    const mine = new Map<number, Run>();
    conn.setEncoding("utf8");
    conn.on("data", (d: string) => {
      buf += d;
      if (buf.length > 4 * 1024 * 1024) return conn.destroy();
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        let msg: { op?: string; id?: number; plan?: JailPlan; env?: Record<string, string>; signal?: string };
        try {
          msg = JSON.parse(line);
        } catch {
          continue;
        }
        const id = Number(msg.id);
        if (!Number.isInteger(id)) continue;
        if (msg.op === "spawn") {
          try {
            start(conn, id, msg.plan!, msg.env ?? {});
            for (const r of runs) if (r.conn === conn && r.id === id) mine.set(id, r);
          } catch (err) {
            log(`refused a run: ${(err as Error).message}`);
            send(conn, { op: "error", id, message: (err as Error).message });
            send(conn, { op: "exit", id, code: 126, signal: null, removed: [] });
          }
        } else if (msg.op === "kill") {
          const r = mine.get(id);
          if (r) kill(r, String(msg.signal ?? "SIGTERM"));
        }
      }
    });
    const gone = () => {
      for (const r of mine.values()) killRun(r.watched);
    };
    conn.on("close", gone);
    conn.on("error", gone);
  });
  server.listen(SOCKET, () => {
    chownSync(SOCKET, 0, APP_GID);
    chmodSync(SOCKET, 0o660);
    log(`ready on ${SOCKET} (uids ${UID_BASE + 1}-${UID_BASE + SLOTS}, group ${GAME_GID}; commands ${[...COMMANDS].join(", ")})`);
  });
  const stop = () => {
    for (const r of runs) killRun(r.watched);
    server.close();
    setTimeout(() => process.exit(0), 500).unref();
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
}

main();
