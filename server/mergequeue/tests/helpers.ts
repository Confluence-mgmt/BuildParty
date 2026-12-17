// Test doubles for the merge queue: a tiny game folder, gates with a real
// "does it still build" rule, and a fake live world with clients that each
// download every update after their own delay.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { listFiles, treeHash } from "../../harness/src/workspace.ts";
import type { GateName, GateReport, GateRunner, GateInput } from "../../harness/src/types.ts";
import type { Change, LiveTarget } from "../src/types.ts";

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function tmp(prefix = "bp-mq-"): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

export function writeTree(dir: string, files: Record<string, string>): string {
  for (const [f, c] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, f)), { recursive: true });
    writeFileSync(join(dir, f), c);
  }
  return dir;
}

export const read = (dir: string, f: string) => readFileSync(join(dir, f), "utf8");

/**
 * The build rule: every `call <name>` in a script needs a `func <name>`
 * somewhere in the game, and no script may contain `BROKEN`. So a change can
 * pass on its own base and break on top of another lane's rename.
 */
export function buildErrors(dir: string): string[] {
  const files = listFiles(dir).filter((f) => f.endsWith(".gd"));
  const text = files.map((f) => [f, readFileSync(join(dir, f), "utf8")] as const);
  const funcs = new Set(text.flatMap(([, t]) => [...t.matchAll(/^func (\w+)/gm)].map((m) => m[1]!)));
  const errs: string[] = [];
  for (const [f, t] of text) {
    if (t.includes("BROKEN")) errs.push(`${f}: parse error`);
    for (const m of t.matchAll(/\bcall (\w+)/g)) if (!funcs.has(m[1]!)) errs.push(`${f}: calls ${m[1]} but no script defines it`);
  }
  return errs;
}

export class FakeGates implements GateRunner {
  runs: { taskId?: string; tree: string; accepted: boolean }[] = [];
  /** Hold every gate run until released (to fill the queue). */
  hold?: Promise<void>;
  constructor(private ms = 5) {}

  async run(input: GateInput): Promise<GateReport> {
    await this.hold;
    const step = async (g: GateName) => {
      input.onGate?.(g);
      await sleep(this.ms);
    };
    await step("build");
    const errs = buildErrors(input.copyDir);
    const tree = treeHash(input.copyDir);
    const report = (accepted: boolean, failedGate?: GateName, reason?: string): GateReport => ({
      accepted, failedGate, reason, screenshots: [], usage: { costUsd: 0, turns: 0 },
      gates: (["build", "playtest", "reviewer"] as GateName[]).map((g) => ({ gate: g, ok: accepted || g !== failedGate, reason: reason ?? "ok", skipped: !accepted && g !== "build" })),
    });
    let r: GateReport;
    if (errs.length) r = report(false, "build", errs.join("; "));
    else {
      await step("playtest");
      await step("reviewer");
      r = report(true);
    }
    this.runs.push({ taskId: input.taskId, tree, accepted: r.accepted });
    return r;
  }
}

/**
 * A live world: the server takes each version's files, then every client
 * downloads them after its own delay. apply() resolves once all clients have
 * the update; `checks` records, after every merge, whether server, clients
 * and the live folder hold the same tree.
 */
export class FakeWorld implements LiveTarget {
  server = "";
  clients: Record<string, string>;
  versions: string[] = [];
  checks: { version: string; converged: boolean; changes: string[] }[] = [];
  failNext = 0;
  constructor(names: string[], private delays: number[] = [3, 7, 12]) {
    this.clients = Object.fromEntries(names.map((n) => [n, ""]));
  }

  start(dir: string, version: string): void {
    this.server = treeHash(dir);
    for (const n of Object.keys(this.clients)) this.clients[n] = this.server;
    this.versions.push(version);
  }

  async apply(req: { gameDir: string; version: string; changes: Change[] }): Promise<{ ok: boolean; error?: string; ms?: number }> {
    if (this.failNext > 0) {
      this.failNext--;
      return { ok: false, error: "the patch did not load (fake)" };
    }
    const t0 = Date.now();
    const tree = treeHash(req.gameDir);
    this.server = tree;
    await Promise.all(Object.keys(this.clients).map(async (n, i) => {
      await sleep(this.delays[i % this.delays.length]!);
      this.clients[n] = tree;
    }));
    this.versions.push(req.version);
    const converged = treeHash(req.gameDir) === this.server && Object.values(this.clients).every((c) => c === this.server);
    this.checks.push({ version: req.version, converged, changes: req.changes.map((c) => c.id) });
    return { ok: true, ms: Date.now() - t0 };
  }
}

/** A Change built by hand from a base folder and edits. */
export function change(baseDir: string, version: string, id: string, laneId: string, edits: Record<string, string | null>, extra: Partial<Change> = {}): Change {
  const files = new Map<string, Buffer | null>();
  const base = new Map<string, Buffer | null>();
  for (const [f, c] of Object.entries(edits)) {
    files.set(f, c === null ? null : Buffer.from(c));
    try {
      base.set(f, readFileSync(join(baseDir, f)));
    } catch {
      base.set(f, null);
    }
  }
  return { id, laneId, title: id, kind: "feature", acceptance: [`${id} works`], baseVersion: version, files, base, ...extra };
}
