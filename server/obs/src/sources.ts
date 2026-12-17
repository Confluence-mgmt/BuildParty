// What the party server's metrics are made of (T-39). Collectors read the
// live rooms, the game manager and the party database at scrape time; reloads
// come from the hot-reload events. Structural types only, so server/obs does
// not import server/app.
import { Histogram, type Registry } from "./metrics.ts";

/** better-sqlite3 (or node:sqlite), the few calls used. */
export interface SqliteLike {
  prepare(sql: string): { get(...a: unknown[]): unknown; all(...a: unknown[]): unknown[] };
}

export interface BoardLike {
  members: { id: string; connected?: boolean }[];
  tasks: { id: string; status: string; gate?: Record<string, string> }[];
}

export interface RoomLike {
  party: { state: BoardLike };
}

export interface GamesLike {
  view(partyId: string): { status: string; host?: string } | undefined;
}

export interface ReloadEventLike {
  kind: string;
  reload?: { event: string; path?: string; ms?: number };
}

export interface LiveLike {
  onEvent(fn: (partyId: string, e: ReloadEventLike) => void): () => void;
}

export interface PartySources {
  sqlite: SqliteLike;
  partyIds(): string[];
  /** The party's room when it is loaded in this process. */
  room(partyId: string): RoomLike | undefined;
  games?: GamesLike;
  live?: LiveLike;
  now?: () => number;
}

export const TASK_STATUSES = ["todo", "doing", "review", "done", "failed"] as const;
export const GATES = ["build", "playtest", "reviewer"] as const;
export const GAME_STATUSES = ["starting", "running", "stopped", "crashed"] as const;
export const RELOAD_BUCKETS = [0.25, 0.5, 1, 2, 5, 10, 20, 30, 60, 120, 300];

/** Registers the party metrics and their collectors; returns a function that stops listening to reloads. */
export function partyMetrics(reg: Registry, src: PartySources): () => void {
  const now = src.now ?? Date.now;
  const stored = reg.gauge("bp_parties_stored", "Parties in the database");
  const loaded = reg.gauge("bp_parties_loaded", "Parties with a room loaded in this process");
  const active = reg.gauge("bp_parties_active", "Loaded parties with at least one friend connected");
  const players = reg.gauge("bp_players_connected", "Friends connected to a party room");
  const members = reg.gauge("bp_party_members", "Members of loaded parties, connected or not");
  const games = reg.gauge("bp_game_servers", "Game servers (one per party world) by status and host", ["status", "host"]);
  const tasks = reg.gauge("bp_harness_tasks", "Board tasks (harness work) in loaded parties by status", ["status"]);
  const gates = reg.counter("bp_gate_failures_total", "Gate failures reported on Board tasks (build check, headless playtest, Reviewer), from the party event log", ["gate"]);
  const spendHour = reg.gauge("bp_model_spend_usd_last_hour", "Model and harness spend in the last hour, USD, by agent (budget_costs)", ["agent"]);
  const spendTotal = reg.gauge("bp_model_spend_usd_total", "Model and harness spend since the database was made, USD, by agent", ["agent"]);
  const reloadMs = reg.histogram("bp_reload_duration_seconds", "Hot reloads into a live world, start to every player on it, by path (live patch or restart)", ["path"], RELOAD_BUCKETS);
  const reloads = reg.counter("bp_reloads_total", "Hot reloads by result", ["path", "result"]);
  for (const g of GATES) gates.inc({ gate: g }, 0);

  reg.collect(() => {
    const ids = src.partyIds();
    stored.set(undefined, ids.length);
    let nLoaded = 0;
    let nActive = 0;
    let nPlayers = 0;
    let nMembers = 0;
    const byStatus = new Map<string, number>(TASK_STATUSES.map((s) => [s, 0]));
    const byGame = new Map<string, number>();
    for (const id of ids) {
      const room = src.room(id);
      if (room) {
        nLoaded++;
        const s = room.party.state;
        const connected = s.members.filter((m) => m.connected).length;
        nMembers += s.members.length;
        nPlayers += connected;
        if (connected > 0) nActive++;
        for (const t of s.tasks) byStatus.set(t.status, (byStatus.get(t.status) ?? 0) + 1);
      }
      const v = src.games?.view(id);
      if (v) {
        const k = `${v.status}\u0000${v.host ?? "local"}`;
        byGame.set(k, (byGame.get(k) ?? 0) + 1);
      }
    }
    loaded.set(undefined, nLoaded);
    active.set(undefined, nActive);
    players.set(undefined, nPlayers);
    members.set(undefined, nMembers);
    for (const [status, n] of byStatus) tasks.set({ status }, n);
    // Every status shows (0 when none), for the host kinds seen so far.
    const hosts = new Set(["local", ...games.entries().map((e) => e.labels.host), ...[...byGame.keys()].map((k) => k.split("\u0000")[1])]);
    for (const host of hosts) for (const status of GAME_STATUSES) games.set({ status, host }, byGame.get(`${status}\u0000${host}`) ?? 0);
  });

  // Gate failures: from the append-only event log. A failure counts when a task's gate
  // turns to "fail" (the same gate sent again with the next move, e.g. review then
  // failed, is not a new failure); rework (back to todo or doing) wipes the gates.
  let lastEventRow = 0;
  const gateNow = new Map<string, string>();
  reg.collect(() => {
    const rows = src.sqlite
      .prepare("SELECT rowid AS r, party_id AS p, input FROM events WHERE action = 'setTaskStatus' AND rowid > ? ORDER BY rowid LIMIT 20000")
      .all(lastEventRow) as { r: number; p: string; input: string }[];
    for (const row of rows) {
      lastEventRow = Math.max(lastEventRow, Number(row.r));
      let input: { taskId?: unknown; status?: unknown; gate?: Record<string, unknown> };
      try {
        input = JSON.parse(row.input);
      } catch {
        continue;
      }
      const task = `${row.p}\u0000${String(input.taskId)}`;
      if ((input.status === "todo" || input.status === "doing") && !input.gate) for (const g of GATES) gateNow.delete(`${task}\u0000${g}`);
      for (const g of GATES) {
        const v = input.gate?.[g];
        if (typeof v !== "string") continue;
        const k = `${task}\u0000${g}`;
        if (v === "fail" && gateNow.get(k) !== "fail") gates.inc({ gate: g });
        gateNow.set(k, v);
      }
    }
  });

  // Spend: the budget meter's cost rows (T-32b), when that table exists.
  let costsRow = 0;
  const totals = new Map<string, number>();
  reg.collect(() => {
    let hour: { agent: string; usd: number }[];
    try {
      hour = src.sqlite.prepare("SELECT agent, SUM(usd) AS usd FROM budget_costs WHERE at >= ? GROUP BY agent").all(now() - 3_600_000) as { agent: string; usd: number }[];
    } catch {
      return; // no budget table yet
    }
    for (const e of spendHour.entries()) spendHour.set(e.labels, 0);
    for (const r of hour) spendHour.set({ agent: r.agent }, round(Number(r.usd)));
    const rows = src.sqlite.prepare("SELECT rowid AS r, agent, usd FROM budget_costs WHERE rowid > ? ORDER BY rowid LIMIT 50000").all(costsRow) as { r: number; agent: string; usd: number }[];
    for (const r of rows) {
      costsRow = Math.max(costsRow, Number(r.r));
      totals.set(r.agent, (totals.get(r.agent) ?? 0) + Number(r.usd));
    }
    for (const [agent, usd] of totals) spendTotal.set({ agent }, round(usd));
  });

  return src.live?.onEvent((_partyId, e) => recordReload(reloadMs, reloads, e)) ?? (() => undefined);
}

function round(usd: number): number {
  return Math.round(usd * 1e6) / 1e6;
}

export function recordReload(hist: Histogram, count: ReturnType<Registry["counter"]>, e: ReloadEventLike): void {
  if (e.kind !== "reload" || !e.reload) return;
  const path = e.reload.path ?? "unknown";
  if (e.reload.event === "world.reloaded") {
    hist.observe({ path }, Math.max(0, Number(e.reload.ms ?? 0)) / 1000);
    count.inc({ path, result: "ok" });
  } else if (e.reload.event === "world.reload_failed") count.inc({ path, result: "failed" });
}
