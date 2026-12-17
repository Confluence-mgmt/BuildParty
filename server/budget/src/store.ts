// Cost storage (T-32b): one row per cost (a model call's spend, a harness
// task's run, an image batch) and one row per party with the host's current
// budget. The party server passes its own SQLite handle (better-sqlite3); the
// tests use node:sqlite or the in-memory store. Plain text and real columns,
// like the rest of the party database.

/** The few calls of better-sqlite3 (and node:sqlite) this store uses. */
export interface SqliteLike {
  exec(sql: string): unknown;
  prepare(sql: string): {
    run(...args: unknown[]): unknown;
    get(...args: unknown[]): unknown;
    all(...args: unknown[]): unknown[];
  };
}

/** Who spent: the party's agents, by role. */
export type CostAgent = "buddy" | "director" | "producer" | "art-director" | "studio" | "assets" | "callout" | "other" | "unscoped";

export interface CostEntry {
  partyId: string;
  /** ms since the epoch. */
  at: number;
  usd: number;
  agent: CostAgent;
  /** A buddy's friend. */
  memberId?: string;
  laneId?: string;
  /** The Board task the cost belongs to (harness runs, call-out fixes). */
  taskId?: string;
  /** A few words for the meter ("P-02 Add the dash", "3 style frames"). */
  what?: string;
}

export interface CostStore {
  add(e: CostEntry): void;
  list(partyId: string): CostEntry[];
  /** The host's budget once set here (raised); undefined means "the party's starting budget". */
  budget(partyId: string): number | undefined;
  setBudget(partyId: string, usd: number, at?: number): void;
}

export class MemoryCostStore implements CostStore {
  private rows: CostEntry[] = [];
  private budgets = new Map<string, number>();
  add(e: CostEntry): void {
    this.rows.push({ ...e });
  }
  list(partyId: string): CostEntry[] {
    return this.rows.filter((r) => r.partyId === partyId).map((r) => ({ ...r }));
  }
  budget(partyId: string): number | undefined {
    return this.budgets.get(partyId);
  }
  setBudget(partyId: string, usd: number): void {
    this.budgets.set(partyId, usd);
  }
}

interface CostRow {
  party_id: string;
  at: number;
  usd: number;
  agent: string;
  member_id: string | null;
  lane_id: string | null;
  task_id: string | null;
  what: string | null;
}

/** Costs in the party database (tables `budget_costs` and `budget_limits`). */
export class SqliteCostStore implements CostStore {
  constructor(private db: SqliteLike) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS budget_costs (
        party_id TEXT NOT NULL,
        at INTEGER NOT NULL,
        usd REAL NOT NULL,
        agent TEXT NOT NULL,
        member_id TEXT,
        lane_id TEXT,
        task_id TEXT,
        what TEXT
      );
      CREATE INDEX IF NOT EXISTS budget_costs_party ON budget_costs (party_id, at);
      CREATE TABLE IF NOT EXISTS budget_limits (
        party_id TEXT PRIMARY KEY,
        budget_usd REAL NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `);
  }
  add(e: CostEntry): void {
    this.db
      .prepare("INSERT INTO budget_costs (party_id, at, usd, agent, member_id, lane_id, task_id, what) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .run(e.partyId, Math.round(e.at), e.usd, e.agent, e.memberId ?? null, e.laneId ?? null, e.taskId ?? null, e.what ?? null);
  }
  list(partyId: string): CostEntry[] {
    const rows = this.db.prepare("SELECT * FROM budget_costs WHERE party_id = ? ORDER BY at, rowid").all(partyId) as CostRow[];
    return rows.map((r) => ({
      partyId: r.party_id,
      at: Number(r.at),
      usd: Number(r.usd),
      agent: r.agent as CostAgent,
      ...(r.member_id ? { memberId: r.member_id } : {}),
      ...(r.lane_id ? { laneId: r.lane_id } : {}),
      ...(r.task_id ? { taskId: r.task_id } : {}),
      ...(r.what ? { what: r.what } : {}),
    }));
  }
  budget(partyId: string): number | undefined {
    const r = this.db.prepare("SELECT budget_usd FROM budget_limits WHERE party_id = ?").get(partyId) as { budget_usd: number } | undefined;
    return r ? Number(r.budget_usd) : undefined;
  }
  setBudget(partyId: string, usd: number, at = Date.now()): void {
    this.db
      .prepare("INSERT INTO budget_limits (party_id, budget_usd, updated_at) VALUES (?, ?, ?) ON CONFLICT(party_id) DO UPDATE SET budget_usd = excluded.budget_usd, updated_at = excluded.updated_at")
      .run(partyId, usd, Math.round(at));
  }
}
