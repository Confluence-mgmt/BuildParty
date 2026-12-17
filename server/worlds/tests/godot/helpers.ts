/**
 * Real-Godot helpers for the world tests: a scratch copy of games/mp-smoke
 * (no tests/, no .godot/), imported once; a headless game server started with
 * a WorldSession's args; a headless client. Godot comes from $GODOT, or is
 * installed when CI=true or BP_GODOT_TESTS=1 (like the other Godot suites).
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { cpSync, createWriteStream, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, Socket } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createHmac, randomBytes } from "node:crypto";
import { worldTicketKey } from "../../../auth/src/worldkey.ts";

export const REPO = resolve(import.meta.dirname, "../../../..");
const canInstall = process.env.CI === "true" || process.env.BP_GODOT_TESTS === "1";
export const skip = !process.env.GODOT && !canInstall ? "no Godot (set GODOT, or BP_GODOT_TESTS=1 to install it)" : false;

let godotPath = "";
export function godot(): string {
  if (godotPath) return godotPath;
  if (process.env.GODOT) return (godotPath = process.env.GODOT);
  const r = spawnSync(join(REPO, "scripts/ci/install-godot.sh"), [], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`install-godot.sh failed: ${r.stderr}`);
  return (godotPath = r.stdout.trim());
}

/** A scratch copy of a game (a folder under games/, e.g. "mp-smoke" or "_kits/arena"), imported. Remove with rmSync when done. */
export function gameCopy(name = "mp-smoke"): string {
  const dir = mkdtempSync(join(tmpdir(), `bp-world-${name.replace(/[^\w-]/g, "-")}-`));
  const src = join(REPO, "games", name);
  cpSync(src, dir, {
    recursive: true,
    filter: (p) => {
      const rel = p.slice(src.length + 1);
      return !/^(tests|\.godot|addons\/gut|addons\/buildparty_ci)(\/|$)/.test(rel);
    },
  });
  const r = spawnSync(godot(), ["--headless", "--path", dir, "--import"], { encoding: "utf8", env: { ...process.env, XDG_DATA_HOME: join(dir, ".userdata") } });
  if (r.status !== 0) throw new Error(`import failed: ${r.stdout}\n${r.stderr}`);
  return dir;
}

export async function freePort(): Promise<number> {
  return new Promise((ok) => {
    const s = createServer();
    s.listen(0, "127.0.0.1", () => {
      const port = (s.address() as { port: number }).port;
      s.close(() => ok(port));
    });
  });
}

export interface Running {
  proc: ChildProcess;
  log: () => string;
}

/** Start Godot headless on the game with user args (after `--`), plus env (BP_WORLD_KEY for a ticketed server). */
export function run(game: string, name: string, userArgs: string[], env: Record<string, string> = {}): Running {
  const logPath = join(game, `${name}.log`);
  const out = createWriteStream(logPath);
  const proc = spawn(godot(), ["--headless", "--path", game, "--", ...userArgs], {
    env: { ...process.env, XDG_DATA_HOME: join(game, `.userdata-${name}`), ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  proc.stdout!.pipe(out);
  proc.stderr!.pipe(out);
  return { proc, log: () => readFileSync(logPath, "utf8") };
}

export async function waitFor(what: string, cond: () => boolean, ms = 20000): Promise<void> {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

export async function waitPort(port: number, ms = 20000): Promise<void> {
  const end = Date.now() + ms;
  for (;;) {
    const ok = await new Promise<boolean>((r) => {
      const s = new Socket();
      s.once("connect", () => (s.destroy(), r(true)));
      s.once("error", () => r(false));
      s.connect(port, "127.0.0.1");
    });
    if (ok) return;
    if (Date.now() > end) throw new Error(`nothing listening on ${port}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

export function exited(p: ChildProcess): Promise<void> {
  return p.exitCode !== null || p.signalCode ? Promise.resolve() : new Promise((r) => p.once("exit", () => r()));
}

export async function killAll(...ps: (Running | undefined)[]): Promise<void> {
  for (const r of ps) {
    if (r && r.proc.exitCode === null && !r.proc.signalCode) {
      r.proc.kill("SIGKILL");
      await exited(r.proc);
    }
  }
}

/** Last "bumper: counter=N" the server printed. */
export function lastBump(log: string): number {
  const all = [...log.matchAll(/bumper: counter=(\d+)/g)];
  return all.length ? Number(all[all.length - 1][1]) : 0;
}

/**
 * T-24d: a party server's ticket key and its world tickets, signed exactly as
 * server/auth/src/ticket.ts signs them (T-32a, kinds from PR 63): `bpt1.` +
 * base64url JSON {p, m, e, s, u} + "." + base64url HMAC-SHA256(key, "ticket"
 * NUL payload). The party server's own tickets reach real worlds in
 * make live-world-test and the T-26 world e2e. `envFor(party)` is what the
 * game host gives a world: T-26b, that party's world key (never the ticket
 * key), which signs its world tickets.
 */
export function ticketing(nowS: () => number = () => Math.floor(Date.now() / 1000)) {
  const key = randomBytes(32);
  const sign = (k: Buffer, body: object) => {
    const payload = Buffer.from(JSON.stringify(body)).toString("base64url");
    const mac = createHmac("sha256", k).update("ticket").update("\0").update(payload).digest().toString("base64url");
    return `bpt1.${payload}.${mac}`;
  };
  return {
    key,
    envFor: (party: string) => ({ BP_WORLD_KEY: worldTicketKey(key, party).toString("base64url") }),
    /** A world ticket for `member` of `party`, valid `ttl` seconds (negative = already expired). */
    ticket: (party: string, member: string, ttl = 3600, use = "world") => sign(use === "world" ? worldTicketKey(key, party) : key, { p: party, m: member, e: nowS() + ttl, s: "test", u: use }),
    /** T-26b: a ticket for `party` signed with `signer`'s world key (that world checks it, then refuses the party). */
    signedBy: (signer: string, party: string, member: string, use = "world") => sign(worldTicketKey(key, signer), { p: party, m: member, e: nowS() + 3600, s: "test", u: use }),
    /** The same ticket signed with another key (a forgery). */
    forged: (party: string, member: string) => sign(randomBytes(32), { p: party, m: member, e: nowS() + 3600, s: "test", u: "world" }),
  };
}

export function removeGame(dir: string): void {
  rmSync(dir, { recursive: true, force: true });
}
