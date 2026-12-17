import { createServer, type Server } from "node:http";
import { connect, type Socket } from "node:net";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { attachPlayProxy, GameManager, LocalGameHost, PortPool, type LocalOptions, type ManagerOptions } from "../src/index.ts";
import { portIsFree } from "../src/util.ts";

export const FAKE = fileURLToPath(new URL("./fixtures/fake-game-server.mjs", import.meta.url));

/** A free block of `n` ports for one test's pool. */
export async function freeRange(n: number): Promise<{ from: number; to: number }> {
  for (let tries = 0; tries < 50; tries++) {
    const from = 20000 + Math.floor(Math.random() * 30000);
    let ok = true;
    for (let p = from; p < from + n; p++) if (!(await portIsFree(p))) ok = false;
    if (ok) return { from, to: from + n - 1 };
  }
  throw new Error("no free port range");
}

export interface Rig {
  host: LocalGameHost;
  manager: GameManager;
  http: Server;
  port: number;
  notices: { partyId: string; text: string }[];
  close(): Promise<void>;
}

/** A LocalGameHost running the fake game server, a GameManager and an HTTP server with the /play proxy. */
export async function rig({ env, portCount, ...opts }: Partial<LocalOptions> & { env?: (partyId: string, launch: number) => Record<string, string | undefined>; portCount?: number } = {}, mopts: ManagerOptions = {}): Promise<Rig> {
  const range = await freeRange(portCount ?? 4);
  const launches = new Map<string, number>();
  const host = new LocalGameHost({
    ports: new PortPool(range.from, range.to),
    dataRoot: mkdtempSync(join(tmpdir(), "bp-gamehost-")),
    launch: (i) => {
      if (i.gameSlug === "missing") return undefined;
      const n = i.port ? (launches.get(i.partyId) ?? 0) + 1 : 0;
      if (i.port) launches.set(i.partyId, n);
      return {
        cmd: process.execPath,
        args: [FAKE, "--", "--server", `--port=${i.port}`, `--token=${i.token}`, `--max-players=${i.maxPlayers}`],
        env: { FAKE_PARTY: i.partyId, ...(env?.(i.partyId, n) ?? {}) },
      };
    },
    readyTimeoutMs: 5_000,
    restartDelayMs: 50,
    sampleMs: 100,
    ...opts,
  });
  const notices: Rig["notices"] = [];
  const manager = new GameManager(host, { notice: (partyId, text) => notices.push({ partyId, text }), ...mopts });
  const http = createServer((_req, res) => res.writeHead(404).end());
  attachPlayProxy(http, {
    target: (id) => manager.target(id),
    opened: (id) => manager.playerOpened(id),
    closed: (id) => manager.playerClosed(id),
  });
  await new Promise<void>((r) => http.listen(0, "127.0.0.1", () => r()));
  const port = (http.address() as { port: number }).port;
  return {
    host,
    manager,
    http,
    port,
    notices,
    async close() {
      await manager.close();
      http.closeAllConnections();
      await new Promise<void>((r) => http.close(() => r()));
    },
  };
}

export async function until(what: string, fn: () => boolean, ms = 8_000): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (fn()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`timed out waiting for ${what}`);
}

/** A player: WebSocket through the proxy, sends the token, waits for the answer. */
export class Player {
  ws: WebSocket;
  inbox: Record<string, unknown>[] = [];
  closed = false;
  constructor(url: string) {
    this.ws = new WebSocket(url);
    this.ws.addEventListener("message", (e) => this.inbox.push(JSON.parse(String(e.data))));
    this.ws.addEventListener("close", () => (this.closed = true));
    this.ws.addEventListener("error", () => (this.closed = true));
  }
  /** `partyId`, or a whole same-origin path such as the party server's `/play/<id>?ticket=...` (T-32a). */
  static async join(port: number, partyId: string, token: string): Promise<Player> {
    const p = new Player(`ws://127.0.0.1:${port}${partyId.startsWith("/") ? partyId : `/play/${partyId}`}`);
    await p.opened();
    p.ws.send(JSON.stringify({ token }));
    await p.next();
    return p;
  }
  opened(): Promise<void> {
    return new Promise((resolve, reject) => {
      if (this.ws.readyState === WebSocket.OPEN) return resolve();
      this.ws.addEventListener("open", () => resolve(), { once: true });
      this.ws.addEventListener("error", () => reject(new Error("WebSocket failed")), { once: true });
    });
  }
  async next(): Promise<Record<string, unknown>> {
    await until("a message", () => this.inbox.length > 0 || this.closed, 5_000);
    const m = this.inbox.shift();
    if (!m) throw new Error("closed without a message");
    return m;
  }
  async bump(): Promise<number> {
    this.ws.send(JSON.stringify({ bump: true }));
    return Number((await this.next()).counter);
  }
  close(): void {
    this.ws.close();
  }
}

/** Raw upgrade request, for status codes the WebSocket API hides. */
/** Like upgradeStatus, but keeps the socket open (a client that stays connected). */
export function upgradeHold(port: number, path: string): Promise<{ status: number; sock: Socket }> {
  return new Promise((resolve) => {
    const sock = connect({ port, host: "127.0.0.1" }, () => {
      sock.write(`GET ${path} HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n`);
    });
    let buf = "";
    sock.on("data", (d) => {
      buf += d.toString();
      const m = /^HTTP\/1\.1 (\d+)/.exec(buf);
      if (m) resolve({ status: Number(m[1]), sock });
    });
    sock.on("error", () => resolve({ status: -1, sock }));
    sock.on("close", () => resolve({ status: -1, sock }));
  });
}

export function upgradeStatus(port: number, path: string): Promise<number> {
  return new Promise((resolve) => {
    const sock = connect({ port, host: "127.0.0.1" }, () => {
      sock.write(`GET ${path} HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n`);
    });
    let buf = "";
    sock.on("data", (d) => {
      buf += d.toString();
      const m = /^HTTP\/1\.1 (\d+)/.exec(buf);
      if (m) {
        sock.destroy();
        resolve(Number(m[1]));
      }
    });
    sock.on("error", () => resolve(-1));
    sock.on("close", () => resolve(-1));
  });
}
