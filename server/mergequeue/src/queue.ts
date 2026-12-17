/**
 * The live merge queue (T-23, decision 0023): one per game.
 *
 * Lanes finish changes at any time; the queue is the only writer of the live
 * game folder. Each round it:
 *   1. orders the queue: changes overtaken too often first, then call-out
 *      fixes, then the rest in arrival order;
 *   2. rebases the head on the live version. A file someone else changed
 *      since the change's base is a conflict: another lane's change (or a
 *      Board claim held by another lane) goes to the Director, who merges
 *      compatible edits or asks both owners which version wins; anything else
 *      goes back to its worker with the new base;
 *   3. stacks small, patch-safe changes that still apply cleanly behind the
 *      head (each candidate = live + every change before it) and gates the
 *      candidates in parallel, reusing a gate result when the tree it ran on
 *      is the same;
 *   4. merges the longest passing prefix as one version, hot-reloads it, and
 *      settles each change. A head that fails its gates is rejected; a batch
 *      the world can't take is undone and retried one change at a time.
 * One merge at a time per game.
 */
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createWorkerCopy, listFiles, treeHash } from "../../harness/src/workspace.ts";
import type { GateName, GateReport } from "../../harness/src/types.ts";
import { classify } from "../../livereload/src/classify.ts";
import { diffGames } from "../../livereload/src/diff.ts";
import type { Change, ConflictCase, FileMap, ItemState, MergeQueueOptions, Outcome, QueueItemView, QueueView } from "./types.ts";

interface Item {
  change: Change;
  seq: number;
  overtaken: number;
  state: ItemState;
  gate?: GateName;
  batch?: string[];
  /** Retry alone (its batch could not go live). */
  alone?: boolean;
  resolve: (o: Outcome) => void;
}

interface Writer {
  id: string;
  laneId: string;
  ownerId?: string;
  title: string;
  version: string;
}

/** Folder claims cover what is under them (same rule as packages/board pathsOverlap). */
export function pathsOverlap(a: string, b: string): boolean {
  const dir = (p: string) => (p.endsWith("/") ? p : `${p}/`);
  const bare = (p: string) => (p.endsWith("/") ? p.slice(0, -1) : p);
  if (bare(a) === bare(b)) return true;
  return b.startsWith(dir(a)) || a.startsWith(dir(b));
}

function eq(a: Buffer | null | undefined, b: Buffer | null | undefined): boolean {
  if (a == null || b == null) return a == null && b == null;
  return a.equals(b);
}

function readOrNull(p: string): Buffer | null {
  return existsSync(p) ? readFileSync(p) : null;
}

/** Write a file map onto a folder (null deletes). */
export function applyFiles(dir: string, files: FileMap): void {
  for (const [f, data] of files) {
    if (f.split("/").includes("..") || f.startsWith("/")) throw new Error(`refusing path outside the game: ${f}`);
    const p = join(dir, f);
    if (data === null) rmSync(p, { force: true });
    else {
      mkdirSync(dirname(p), { recursive: true });
      writeFileSync(p, data);
    }
  }
}

/** Default patch-safe rule: T-20 would live-patch it (no restart). */
export function livePatchable(liveDir: string, candidateDir: string): boolean {
  return classify(diffGames(liveDir, candidateDir), liveDir, candidateDir).path !== "restart";
}

export class MergeQueue {
  private items: Item[] = [];
  private seq = 0;
  private n = 0;
  private version: string;
  private writers = new Map<string, Writer>();
  private cache = new Map<string, GateReport>();
  private running = false;
  /** Resolves when the current write to liveDir is done (copyLive waits for it). */
  private writing: Promise<void> = Promise.resolve();
  private roundsMs: number[] = [];
  private stats = { merged: 0, rejected: 0, conflicts: 0, reworked: 0, rounds: 0, batches: 0, gateRuns: 0, gateCacheHits: 0 };
  private idleWaiters: (() => void)[] = [];
  private readonly o: Required<Pick<MergeQueueOptions, "maxBatch" | "smallFiles" | "maxOvertaken" | "gateConcurrency" | "roundEstimateMs">> & MergeQueueOptions;

  constructor(opts: MergeQueueOptions) {
    this.o = { maxBatch: 4, smallFiles: 6, maxOvertaken: 3, gateConcurrency: 2, roundEstimateMs: 90_000, ...opts };
    this.version = opts.liveVersion;
    mkdirSync(opts.workDir, { recursive: true });
  }

  get liveVersion(): string {
    return this.version;
  }

  /** Counters for throughput reports. */
  get counters(): Readonly<MergeQueue["stats"]> {
    return { ...this.stats };
  }

  /**
   * A consistent copy of the live game (never half way through a merge) and
   * its version: where a worker attempt starts.
   */
  async copyLive(dest: string): Promise<string> {
    for (;;) {
      const w = this.writing;
      await w;
      if (w !== this.writing) continue;
      createWorkerCopy(this.o.liveDir, dest);
      return this.version;
    }
  }

  /** Queue a change. Resolves when it is live, rejected, lost a conflict or must be redone. */
  enqueue(change: Change): Promise<Outcome> {
    const old = this.items.find((i) => i.change.id === change.id);
    if (old && old.state === "waiting") {
      this.items = this.items.filter((i) => i !== old);
      old.resolve({ status: "superseded", reason: "a newer change for the same task replaced it" });
    }
    const p = new Promise<Outcome>((resolve) => {
      this.items.push({ change, seq: ++this.seq, overtaken: 0, state: "waiting", resolve });
    });
    this.log(`enqueue ${change.id} (${change.kind}, lane ${change.laneId}, base ${change.baseVersion}, ${change.files.size} file(s))`);
    this.emit();
    void this.kick();
    return p;
  }

  /** Resolves when nothing is queued or merging. */
  idle(): Promise<void> {
    if (!this.running && this.items.length === 0) return Promise.resolve();
    return new Promise((r) => this.idleWaiters.push(r));
  }

  view(): QueueView {
    const avg = this.avgRoundMs();
    const order = this.ordered();
    const items: QueueItemView[] = order.map((it, k) => {
      const v: QueueItemView = {
        taskId: it.change.id,
        laneId: it.change.laneId,
        title: it.change.title,
        kind: it.change.kind,
        position: k + 1,
        state: it.state,
        etaMs: Math.round(avg * (it.state === "waiting" ? k + 1 : 1)),
      };
      if (it.gate && it.state === "gating") v.gate = it.gate;
      if (it.batch && it.batch.length > 1) v.batch = it.batch;
      return v;
    });
    return { game: this.o.game, liveVersion: this.version, items, avgRoundMs: Math.round(avg), merged: this.stats.merged, rejected: this.stats.rejected };
  }

  // ------------------------------------------------------------------ loop

  private async kick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      while (this.items.length) {
        const t0 = this.now();
        try {
          await this.round();
        } catch (e) {
          // A bug or an I/O error must not wedge the queue: reject the head and go on.
          const head = this.ordered()[0];
          this.log(`round error: ${(e as Error).stack ?? e}`);
          if (head) this.settle([head], { status: "rejected", reason: `merge queue error: ${(e as Error).message}` });
        }
        this.roundsMs.push(this.now() - t0);
        this.stats.rounds++;
      }
    } finally {
      this.running = false;
      this.emit();
      for (const w of this.idleWaiters.splice(0)) w();
    }
  }

  /** Overtaken too often first, then call-outs, then arrival order. */
  private ordered(): Item[] {
    const starving = (i: Item) => (i.overtaken >= this.o.maxOvertaken ? 0 : 1);
    const kind = (i: Item) => (i.change.kind === "callout" ? 0 : 1);
    return [...this.items].sort((a, b) => starving(a) - starving(b) || kind(a) - kind(b) || a.seq - b.seq);
  }

  private async round(): Promise<void> {
    const order = this.ordered();
    const head = order[0]!;

    // 2. Rebase the head (Director on conflicts).
    const files = await this.rebase(head);
    if (!files) return;

    // 3. Stack small, patch-safe, cleanly applying changes behind it.
    const batch: { it: Item; files: FileMap }[] = [{ it: head, files }];
    const small = (c: Change) => c.files.size <= this.o.smallFiles;
    if (!head.alone && small(head.change)) {
      for (const it of order.slice(1)) {
        if (batch.length >= this.o.maxBatch) break;
        if (it.alone || !small(it.change)) continue;
        if (batch.some((b) => [...b.files.keys()].some((f) => [...it.change.files.keys()].some((g) => pathsOverlap(f, g))))) continue;
        if (this.moved(it.change).length) continue;
        batch.push({ it, files: it.change.files });
      }
    }

    // Candidates: live + batch[0..i]. Beyond the head, each must stay patch-safe.
    const cands: string[] = [];
    for (let i = 0; i < batch.length; i++) {
      const dir = join(this.o.workDir, `cand-${this.stats.rounds}-${i}`);
      rmSync(dir, { recursive: true, force: true });
      cpSync(this.o.liveDir, dir, { recursive: true });
      for (let k = 0; k <= i; k++) applyFiles(dir, batch[k]!.files);
      if (i > 0 && !(this.o.patchSafe ?? livePatchable)(this.o.liveDir, dir)) {
        rmSync(dir, { recursive: true, force: true });
        batch.length = i;
        break;
      }
      cands.push(dir);
    }
    if (batch.length > 1 && !(this.o.patchSafe ?? livePatchable)(this.o.liveDir, cands[0]!)) {
      // The head itself needs a restart: it goes alone.
      for (const d of cands.slice(1)) rmSync(d, { recursive: true, force: true });
      batch.length = 1;
      cands.length = 1;
    }
    const ids = batch.map((b) => b.it.change.id);
    for (const b of batch) {
      b.it.state = "gating";
      b.it.batch = ids;
    }
    this.emit();

    // Gate the stacked candidates in parallel.
    const reports: ({ report: GateReport; cached: boolean } | undefined)[] = new Array(batch.length);
    let next = 0;
    let failedAt = Infinity;
    const worker = async () => {
      while (next < batch.length) {
        const i = next++;
        if (i > failedAt) continue;
        const r = await this.gate(batch[i]!.it, cands[i]!, i);
        reports[i] = r;
        if (!r.report.accepted) failedAt = Math.min(failedAt, i);
      }
    };
    await Promise.all(Array.from({ length: Math.min(this.o.gateConcurrency, batch.length) }, worker));
    for (const d of cands) rmSync(d, { recursive: true, force: true });
    const k = reports.findIndex((r) => !r || !r.report.accepted);
    const pass = k === -1 ? batch.length : k;
    for (const b of batch.slice(pass)) {
      b.it.state = "waiting";
      delete b.it.gate;
      delete b.it.batch;
    }
    if (pass === 0) {
      const r = reports[0]!.report;
      this.settle([head], { status: "rejected", reason: r.reason ?? `failed the ${r.failedGate ?? "build"} gate`, gate: r.failedGate, report: r });
      return;
    }

    // 4. Merge the passing prefix as one version, then put it live.
    const accepted = batch.slice(0, pass);
    const merged = new Map<string, Buffer | null>();
    for (const b of accepted) for (const [f, d] of b.files) merged.set(f, d);
    const before = new Map<string, Buffer | null>();
    for (const f of merged.keys()) before.set(f, readOrNull(join(this.o.liveDir, f)));
    const version = (this.o.versionName ?? ((n: number) => `${this.o.game}-m${n}`))(this.n + 1);
    for (const b of accepted) {
      b.it.state = "merging";
      delete b.it.gate;
    }
    this.emit();
    await this.write(() => applyFiles(this.o.liveDir, merged));
    const prev = this.version;
    this.version = version;
    this.n++;
    for (const b of accepted) b.it.state = "going-live";
    this.emit();
    const t0 = this.now();
    const changes = accepted.map((b) => b.it.change);
    const live = this.o.live
      ? await this.o.live.apply({
          gameDir: this.o.liveDir, version, changes,
          who: [...new Set(changes.map((c) => c.ownerId ?? c.laneId))].join(", "),
          task: changes.map((c) => c.title).join("; "),
        }).catch((e: Error) => ({ ok: false, error: e.message, ms: undefined, lagging: undefined }))
      : { ok: true as const, ms: 0 };
    if (!live.ok) {
      // The world went back to `prev` (T-20 rolls itself back): so does the folder.
      await this.write(() => applyFiles(this.o.liveDir, before));
      this.version = prev;
      this.log(`live update ${version} failed: ${live.error}; folder back on ${prev}`);
      if (accepted.length > 1) {
        for (const b of accepted) {
          b.it.state = "waiting";
          b.it.alone = true;
          delete b.it.batch;
        }
        this.emit();
        return;
      }
      this.settle([head], { status: "rejected", reason: `could not go live: ${live.error ?? "unknown error"}` });
      return;
    }
    if (accepted.length > 1) this.stats.batches++;
    for (const b of accepted) {
      for (const f of b.files.keys()) {
        this.writers.set(f, { id: b.it.change.id, laneId: b.it.change.laneId, ownerId: b.it.change.ownerId, title: b.it.change.title, version });
      }
    }
    const ms = (live.ms ?? this.now() - t0);
    this.log(`merged ${version}: ${changes.map((c) => c.id).join(", ")} (live in ${ms} ms)`);
    for (const b of accepted) {
      const r = reports[batch.indexOf(b)]!;
      this.settle([b.it], { status: "merged", version, batch: changes.map((c) => c.id), ms, cached: r.cached ? (["build", "playtest", "reviewer"] as GateName[]) : [] });
    }
    try {
      this.o.onMerged?.(version, changes);
    } catch (e) {
      this.log(`onMerged threw: ${(e as Error).message}`);
    }
  }

  /** Files of a change that someone else changed since its base. */
  private moved(c: Change): string[] {
    const out: string[] = [];
    for (const [f, want] of c.files) {
      const cur = readOrNull(join(this.o.liveDir, f));
      if (eq(cur, c.base.get(f)) || eq(cur, want)) continue;
      out.push(f);
    }
    return out;
  }

  /** The files to merge for the head, or undefined when it left the queue. */
  private async rebase(it: Item): Promise<FileMap | undefined> {
    const c = it.change;
    const moved = this.moved(c);
    if (!moved.length) return c.files;
    const claims = this.o.claims?.() ?? [];
    const writer = moved.map((f) => this.writers.get(f)).find((w) => w && w.laneId !== c.laneId);
    const claim = claims.find((cl) => cl.laneId !== c.laneId && cl.taskId !== c.id && moved.some((f) => pathsOverlap(cl.path, f)));
    const other = writer ?? (claim ? { id: claim.taskId, laneId: claim.laneId, title: `task ${claim.taskId}` } : undefined);
    const newBase = this.version;
    if (!other || !this.o.director) {
      // Same lane (its own earlier change moved the file), or nobody to ask: back to the worker.
      this.stats.reworked++;
      this.settle([it], {
        status: "rework", newBase, files: moved,
        reason: other
          ? `${moved.join(", ")} changed live (by ${other.title}); redo the change on ${newBase}`
          : `${moved.join(", ")} changed since ${c.baseVersion}; redo the change on ${newBase}`,
      });
      return undefined;
    }
    this.stats.conflicts++;
    it.state = "director";
    this.emit();
    const kase: ConflictCase = {
      change: { id: c.id, laneId: c.laneId, ownerId: c.ownerId, title: c.title },
      live: { id: other.id, laneId: other.laneId, ownerId: "ownerId" in other ? other.ownerId : undefined, title: other.title },
      files: moved.map((f) => ({ path: f, base: c.base.get(f) ?? null, live: readOrNull(join(this.o.liveDir, f)), change: c.files.get(f) ?? null })),
    };
    const res = await this.o.director.resolve(kase);
    it.state = "waiting";
    if ("merged" in res) {
      const files = new Map(c.files);
      for (const [f, d] of res.merged) files.set(f, d);
      c.resolvedBy = res.reason;
      this.log(`director merged ${c.id} with ${other.id}: ${res.reason}`);
      return files;
    }
    if (res.winner === "live") {
      this.settle([it], { status: "conflict-lost", winner: other.id, reason: res.reason });
      return undefined;
    }
    c.resolvedBy = res.reason;
    this.log(`director: ${c.id} wins over ${other.id}: ${res.reason}`);
    return c.files;
  }

  private async gate(it: Item, dir: string, i: number): Promise<{ report: GateReport; cached: boolean }> {
    const c = it.change;
    const tree = treeHash(dir);
    if (c.gated && c.gated.tree === tree && c.gated.report.accepted) {
      this.stats.gateCacheHits++;
      return { report: c.gated.report, cached: true };
    }
    const key = `${tree}|${c.id}`;
    const hit = this.cache.get(key);
    if (hit) {
      this.stats.gateCacheHits++;
      return { report: hit, cached: true };
    }
    this.stats.gateRuns++;
    const report = await this.o.gates.run({
      task: c.title,
      taskId: c.id,
      acceptance: c.acceptance,
      gameDir: this.o.liveDir,
      copyDir: dir,
      outDir: join(this.o.workDir, "gates", `${this.stats.rounds}-${i}-${c.id}`),
      onGate: (g) => {
        it.gate = g;
        this.emit();
      },
    });
    this.cache.set(key, report);
    return { report, cached: false };
  }

  private settle(items: Item[], outcome: Outcome): void {
    for (const it of items) {
      if (!this.items.includes(it)) continue;
      this.items = this.items.filter((x) => x !== it);
      // Fairness: every change that arrived earlier and is still waiting was overtaken once.
      for (const w of this.items) if (w.seq < it.seq) w.overtaken++;
      if (outcome.status === "merged") this.stats.merged++;
      else if (outcome.status === "rejected" || outcome.status === "conflict-lost") this.stats.rejected++;
      this.log(`${it.change.id}: ${outcome.status}${"reason" in outcome ? ` (${outcome.reason})` : ""}`);
      try {
        this.o.onOutcome?.(it.change, outcome);
      } catch (e) {
        this.log(`onOutcome threw: ${(e as Error).message}`);
      }
      it.resolve(outcome);
    }
    this.emit();
  }

  private async write(fn: () => void): Promise<void> {
    let done!: () => void;
    const p = new Promise<void>((r) => (done = r));
    const prev = this.writing;
    this.writing = p;
    await prev;
    try {
      fn();
    } finally {
      done();
    }
  }

  private avgRoundMs(): number {
    const last = this.roundsMs.slice(-10);
    return last.length ? last.reduce((a, b) => a + b, 0) / last.length : this.o.roundEstimateMs;
  }

  private emit(): void {
    try {
      this.o.onView?.(this.view());
    } catch (e) {
      this.log(`onView threw: ${(e as Error).message}`);
    }
  }

  private now(): number {
    return (this.o.now ?? Date.now)();
  }

  private log(line: string): void {
    this.o.log?.(`[mergequeue ${this.o.game}] ${line}`);
  }
}

/** Every file of a game as a map (tests and tools). */
export function readTree(dir: string): FileMap {
  const out: FileMap = new Map();
  for (const f of listFiles(dir)) out.set(f, readFileSync(join(dir, f)));
  return out;
}
