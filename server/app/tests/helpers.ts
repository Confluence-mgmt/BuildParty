/** Test helpers: a party server on a free port and a client that mirrors the Board from state messages. */
import { createServer } from "node:net";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client, type Room } from "@colyseus/sdk";
import { ServerMessage, type BoardState, type PartyGame, type Session, type WorldReload } from "@buildparty/protocol";
import { applyPatch } from "../src/patch.ts";
import { loadConfig, type Config } from "../src/config.ts";

export function freePort(): Promise<number> {
  return new Promise((res, rej) => {
    const s = createServer();
    s.listen(0, "127.0.0.1", () => {
      const a = s.address();
      const port = typeof a === "object" && a ? a.port : 0;
      s.close(() => res(port));
    });
    s.on("error", rej);
  });
}

export function tmpDb(): string {
  return join(mkdtempSync(join(tmpdir(), "bp-app-")), "party.sqlite");
}

export async function testConfig(over: Partial<Config> = {}): Promise<Config> {
  return { ...loadConfig({}), host: "127.0.0.1", port: await freePort(), databasePath: tmpDb(), reconnectSeconds: 5, ...over };
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function until<T>(fn: () => T | undefined | false, what: string, ms = 5000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(15);
  }
}

export interface Notice { level: string; code?: string; text: string }
export interface Welcome { partyId: string; memberId: string; memberToken: string }

/** One friend's connection. `board` is rebuilt only from full states and patches, like a real client. */
export class Friend {
  board?: BoardState;
  seq = -1;
  welcome?: Welcome;
  notices: Notice[] = [];
  buddy: { memberId: string; text: string }[] = [];
  gaps = 0;
  /** Server messages that failed protocol validation. */
  invalid: unknown[] = [];
  /** T-20b: hot-reload events, oldest first. */
  world: WorldReload[] = [];
  /** T-22: the party's game world, newest. */
  game?: PartyGame | null;
  /** UI-3: every state message as it came (to check what a patch carries). */
  states: unknown[] = [];
  /** UI-3: the newest session message's session. */
  session?: Session;

  private constructor(readonly room: Room) {}

  static async join(url: string, partyId: string, options: Record<string, unknown>): Promise<Friend> {
    const client = new Client(url);
    const room = await client.joinById(partyId, { v: 1, type: "join", ...options });
    return Friend.wrap(room);
  }

  static async reconnect(url: string, token: string): Promise<Friend> {
    const room = await new Client(url).reconnect(token);
    return Friend.wrap(room);
  }

  private static wrap(room: Room): Friend {
    const f = new Friend(room);
    room.onMessage("welcome", (m: Welcome) => (f.welcome = m));
    room.onMessage("world", (m: { reload: WorldReload }) => f.world.push(m.reload));
    room.onMessage("game", (m: { game: PartyGame | null }) => (f.game = m.game));
    for (const t of ["state", "notice", "buddy-say", "welcome", "session", "world", "game"]) room.onMessage(t, (m: unknown) => {
      if (!ServerMessage.safeParse(m).success) f.invalid.push(m);
    });
    room.onMessage("notice", (m: Notice) => f.notices.push(m));
    room.onMessage("buddy-say", (m: { memberId: string; text: string }) => f.buddy.push(m));
    room.onMessage("session", (m: { session: Session }) => (f.session = m.session));
    room.onMessage("state", (m: { seq: number; full?: BoardState; patch?: never[] }) => {
      f.states.push(m);
      if (m.full) {
        f.board = m.full;
        f.seq = m.seq;
      } else if (m.patch && f.board) {
        if (m.seq !== f.seq + 1) f.gaps++;
        f.board = applyPatch(f.board, m.patch);
        f.seq = m.seq;
      }
    });
    return f;
  }

  send(msg: Record<string, unknown>): void {
    this.room.send(msg.type as string, { v: 1, ...msg });
  }

  get me() {
    return this.board?.members.find((m) => m.id === this.welcome?.memberId);
  }

  async ready(): Promise<this> {
    await until(() => this.welcome && this.board, "welcome and full state");
    return this;
  }

  lastNotice(code: string, ms = 3000): Promise<Notice> {
    return until(() => this.notices.find((n) => n.code === code), `notice ${code}`, ms);
  }
}

export async function postJson(base: string, path: string, body: unknown, headers: Record<string, string> = {}) {
  const r = await fetch(base + path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
  return { status: r.status, json: (await r.json().catch(() => ({}))) as any };
}
