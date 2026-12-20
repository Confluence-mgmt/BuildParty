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
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createWorkerCopy, listFiles, treeHash } from "../../harness/src/workspace.ts";
import type { GateName, GateReport } from "../../harness/src/types.ts";
import { classify } from "../../livereload/src/classify.ts";
import { merge3 } from "./merge3.ts";
import { diffGames } from "../../livereload/src/diff.ts";
import type { Change, ConflictCase, FileMap, ItemState, MergeQueueOptions, Outcome, Parked, QueueItemView, QueueView } from "./types.ts";

interface Item {
  change: Change;
  seq: number;
  overtaken: number;
  state: ItemState;
  gate?: GateName;
  batch?: string[];
  /** Retry alone (its batch could not go live). */
  alone?: boolean;
  /** A newer change for the same task arrived while this one was gating. */
  replaced?: boolean;
  /** A Director case in progress (the item is not a head meanwhile). */
  deciding?: Promise<void>;
  /** The files of its open Director case: other changes touching them wait too (T-51). */
  caseFiles?: string[];
  /** The Director's decision, valid while the moved files still have the bytes it saw. */
  resolved?: { files: FileMap; seen: FileMap };
  /** T-51b: the decision that keeps this change; told how it ended (`ConflictResolver.settled`). */
  decisionId?: string;
  /** T-51c: aborted when the queue stops waiting for its open case (the resolver then decides nothing). */
  abort?: AbortController;
  resolve: (o: Outcome) => void;
}

interface Writer {
  id: string;
  laneId: string;
  kind?: Change["kind"];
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

const isLink = (p: string) => lstatSync(p, { throwIfNoEntry: false })?.isSymbolicLink() ?? false;

/**
 * Why these paths may not be written into `dir`, or undefined when they may:
 * normalized, relative, inside the game, and no symlink on the way (dangling
 * ones included: writing through one would create its target outside).
 */
export function badPath(dir: string, paths: Iterable<string>): string | undefined {
  for (const f of paths) {
    const parts = f.split("/");
    if (f.startsWith("/") || f.includes("\\") || parts.some((x) => x === "" || x === "." || x === "..")) {
      return `refusing path outside the game or not normalized: ${JSON.stringify(f)}`;
    }
    for (let k = 1; k < parts.length; k++) {
      if (isLink(join(dir, ...parts.slice(0, k)))) return `refusing to write through a symlinked folder: ${parts.slice(0, k).join("/")}`;
    }
    if (isLink(join(dir, f))) return `refusing to overwrite a symlink: ${f}`;
  }
  return undefined;
}

/** Write a file map onto a folder (null deletes). Every path is checked before any byte is written. */
export function applyFiles(dir: string, files: FileMap): void {
  const bad = badPath(dir, files.keys());
  if (bad) throw new Error(bad);
  for (const [f, data] of files) {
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
  private wake?: () => void;
  /** This round's head and batch (for the error fallback). */
  private current?: { head: Item; batch: Item[] };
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
    const bad = badPath(this.o.liveDir, change.files.keys());
    if (bad) {
      this.log(`${change.id}: rejected at the door (${bad})`);
      const outcome: Outcome = { status: "rejected", reason: bad };
      this.stats.rejected++;
      try {
        this.o.onOutcome?.(change, outcome);
      } catch (e) {
        this.log(`onOutcome threw: ${(e as Error).message}`);
      }
      return Promise.resolve(outcome);
    }
    for (const old of this.items.filter((i) => i.change.id === change.id)) {
      if (old.state === "waiting" || old.state === "director") {
        // A pending Director case ignores items that left the queue.
        this.items = this.items.filter((i) => i !== old);
        old.abort?.abort();
        this.decided(old, "withdrawn", "a newer change for the same task replaced it");
        old.resolve({ status: "superseded", reason: "a newer change for the same task replaced it" });
      } else {
        // Gating: dropped before the merge. Merging or going live: it lands if the
        // world takes it (the new change then rebases on it); if the world refuses
        // it, it is settled as superseded instead of being retried.
        old.replaced = true;
      }
    }
    const p = new Promise<Outcome>((resolve) => {
      this.items.push({ change, seq: ++this.seq, overtaken: 0, state: "waiting", resolve });
    });
    this.log(`enqueue ${change.id} (${change.kind}, lane ${change.laneId}, base ${change.baseVersion}, ${change.files.size} file(s))`);
    this.emit();
    this.wake?.();
    void this.kick();
    return p;
  }

  /**
   * T-51: brings a parked version back (one-tap undo, or a recovered loser)
   * as a new change. It goes through the rebase and the gates like any
   * change; a file someone changed after the decision is merged or decided
   * again, never overwritten.
   */
  restore(p: Parked, opts: { id?: string; title?: string; kind?: Change["kind"] } = {}): Promise<Outcome> {
    // Its own base (the winner's bytes at decision time): a file that moved
    // since rebases like any change, so a later friend's edit is never overwritten.
    const base: FileMap = new Map([...p.files.keys()].map((f) => [f, p.base?.has(f) ? p.base.get(f)! : readOrNull(join(this.o.liveDir, f))]));
    // Nothing to bring back (e.g. the decision's winner is not live yet): refuse, so an undo stays undoable.
    if ([...p.files].every(([f, want]) => eq(readOrNull(join(this.o.liveDir, f)), want))) {
      const outcome: Outcome = { status: "rejected", reason: "nothing to bring back yet: the game already has this version (is the decision live?)" };
      return Promise.resolve(outcome);
    }
    return this.enqueue({
      id: opts.id ?? `${p.taskId}-restore-${p.id}`,
      laneId: p.laneId,
      ...(p.ownerId ? { ownerId: p.ownerId } : {}),
      title: opts.title ?? `bring back "${p.title}"`,
      kind: opts.kind ?? "feature",
      acceptance: [],
      baseVersion: this.version,
      files: new Map(p.files),
      base,
      resolvedBy: `restored from ${p.id} (decision ${p.decisionId})`,
    });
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
        let worked = true;
        try {
          this.current = undefined;
          worked = await this.round();
        } catch (e) {
          // A bug or an I/O error must not wedge the queue: reject the head and go on.
          const cur = this.current;
          this.log(`round error: ${(e as Error).stack ?? e}`);
          const stale = (cur?.batch ?? []).filter((it) => it.replaced && it !== cur?.head);
          if (stale.length) this.settle(stale, { status: "superseded", reason: "a newer change for the same task replaced it" });
          for (const it of cur?.batch ?? []) {
            it.state = "waiting";
            delete it.gate;
            delete it.batch;
          }
          if (cur) this.settle([cur.head], { status: "rejected", reason: `merge queue error: ${(e as Error).message}` });
        }
        if (worked) this.roundsMs.push(this.now() - t0);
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

  /** One round; false when it only waited (not counted in the ETA average). */
  private async round(): Promise<boolean> {
    // Items in a Director case wait aside, and so does any change touching the
    // files of an open case (both sides pause until it is decided); the rest goes on.
    const open = this.items.flatMap((i) => (i.deciding ? (i.caseFiles ?? []) : []));
    const order = this.ordered().filter((i) => !i.deciding && ![...i.change.files.keys()].some((f) => open.some((g) => pathsOverlap(f, g))));
    const head = order[0];
    if (!head) {
      // Everything waits on the Director: sleep until a case ends or a new change arrives.
      await new Promise<void>((r) => {
        this.wake = r;
        // Only open cases (an item paused behind a case has no promise of its own).
        void Promise.race(this.items.flatMap((i) => (i.deciding ? [i.deciding] : []))).then(() => r());
      });
      this.wake = undefined;
      return false;
    }

    this.current = { head, batch: [] };
    // 2. Rebase the head (a Director case starts in the background).
    const files = this.rebase(head);
    if (!files) return true;

    // 3. Stack small, patch-safe, cleanly applying changes behind it.
    const batch: { it: Item; files: FileMap }[] = [{ it: head, files }];
    const small = (c: Change) => c.files.size <= this.o.smallFiles;
    if (!head.alone && small(head.change)) {
      for (const it of order.slice(1)) {
        if (batch.length >= this.o.maxBatch) break;
        if (it.alone || it.deciding || it.resolved || !small(it.change)) continue;
        if (batch.some((b) => [...b.files.keys()].some((f) => [...it.change.files.keys()].some((g) => pathsOverlap(f, g))))) continue;
        if (this.moved(it.change).length) continue;
        batch.push({ it, files: it.change.files });
      }
    }

    // Candidates: live + batch[0..i]. Beyond the head, each must stay patch-safe.
    this.current.batch = batch.map((b) => b.it);
    const cands: string[] = [];
    for (let i = 0; i < batch.length; i++) {
      const dir = join(this.o.workDir, `cand-${this.stats.rounds}-${i}`);
      try {
        rmSync(dir, { recursive: true, force: true });
        cpSync(this.o.liveDir, dir, { recursive: true });
        for (let k = 0; k <= i; k++) applyFiles(dir, batch[k]!.files);
      } catch (e) {
        rmSync(dir, { recursive: true, force: true });
        if (i === 0) {
          this.settle([head], { status: "rejected", reason: `could not build the candidate: ${(e as Error).message}` });
          return true;
        }
        // A member behind the head can't be applied: it goes alone next round, where it fails on its own.
        batch[i]!.it.alone = true;
        batch.length = i;
        break;
      }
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
        let r: { report: GateReport; cached: boolean };
        try {
          r = await this.gate(batch[i]!.it, cands[i]!, i);
        } catch (e) {
          // A gate that throws is a failed gate for that candidate only (not cached).
          const reason = `the gates could not run: ${(e as Error).message}`;
          r = { cached: false, report: { accepted: false, reason, gates: [], screenshots: [], usage: { costUsd: 0, turns: 0 } } };
        }
        reports[i] = r;
        if (!r.report.accepted) failedAt = Math.min(failedAt, i);
      }
    };
    try {
      await Promise.all(Array.from({ length: Math.min(this.o.gateConcurrency, batch.length) }, worker));
    } finally {
      for (const d of cands) rmSync(d, { recursive: true, force: true });
    }
    // A member replaced by a newer change while gating stops the prefix too.
    const k = reports.findIndex((r, i) => !r || !r.report.accepted || batch[i]!.it.replaced);
    const pass = k === -1 ? batch.length : k;
    const replaced = batch.filter((b) => b.it.replaced).map((b) => b.it);
    if (replaced.length) this.settle(replaced, { status: "superseded", reason: "a newer change for the same task replaced it" });
    for (const b of batch.slice(pass)) {
      b.it.state = "waiting";
      delete b.it.gate;
      delete b.it.batch;
    }
    if (pass === 0) {
      if (head.replaced) return true;
      const r = reports[0]!.report;
      this.settle([head], { status: "rejected", reason: r.reason ?? `failed the ${r.failedGate ?? "build"} gate`, gate: r.failedGate, report: r });
      return true;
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
    const t0 = this.now();
    const changes = accepted.map((b) => b.it.change);
    // One lock from the write through the live step and any rollback: a worker
    // copying the live game (copyLive) sees either the old version or the
    // new one once it is live, never one that is about to be undone.
    const live = await this.exclusive(async () => {
      try {
        applyFiles(this.o.liveDir, merged);
      } catch (e) {
        applyFiles(this.o.liveDir, before);
        throw e;
      }
      this.n++;
      for (const b of accepted) b.it.state = "going-live";
      this.emit();
      // T-20b: an adapter that throws synchronously is a failed live step too
      // (inside the promise chain, so the folder below always goes back).
      const live = this.o.live;
      const r = live
        ? await Promise.resolve()
            .then(() =>
              live.apply({
                gameDir: this.o.liveDir, version, changes,
                who: [...new Set(changes.map((c) => c.ownerId ?? c.laneId))].join(", "),
                task: changes.map((c) => c.title).join("; "),
              }),
            )
            .catch((e: unknown) => ({ ok: false, error: e instanceof Error ? e.message : String(e), ms: undefined, lagging: undefined }))
        : { ok: true as const, ms: 0 };
      // The world went back to the previous version (T-20 rolls itself back): so does the folder.
      if (!r.ok) applyFiles(this.o.liveDir, before);
      else this.version = version;
      return r;
    });
    if (!live.ok) {
      this.log(`live update ${version} failed: ${live.error}; folder back on ${this.version}`);
      const stale = accepted.filter((b) => b.it.replaced).map((b) => b.it);
      if (stale.length) this.settle(stale, { status: "superseded", reason: "a newer change for the same task replaced it" });
      if (accepted.length > 1) {
        for (const b of accepted) {
          if (b.it.replaced) continue;
          b.it.state = "waiting";
          b.it.alone = true;
          delete b.it.batch;
        }
        this.emit();
        return true;
      }
      if (!head.replaced) this.settle([head], { status: "rejected", reason: `could not go live: ${live.error ?? "unknown error"}` });
      return true;
    }
    if (accepted.length > 1) this.stats.batches++;
    for (const b of accepted) {
      for (const f of b.files.keys()) {
        this.writers.set(f, { id: b.it.change.id, laneId: b.it.change.laneId, kind: b.it.change.kind, ownerId: b.it.change.ownerId, title: b.it.change.title, version });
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
    return true;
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

  /** The change's files with every moved text file three-way merged onto live; undefined on any overlap. */
  private mergeOnTop(c: Change, moved: string[]): FileMap | undefined {
    const text = (b: Buffer | null | undefined) => (b == null ? null : b.toString("utf8"));
    const isText = (b: Buffer | null | undefined) => b == null || !b.subarray(0, 8000).includes(0);
    const out: FileMap = new Map(c.files);
    for (const f of moved) {
      const base = c.base.get(f);
      const live = readOrNull(join(this.o.liveDir, f));
      const want = c.files.get(f);
      if (base == null || live == null || want == null || !isText(base) || !isText(live) || !isText(want)) return undefined;
      const m = merge3(text(base), text(live), text(want));
      if (!m.ok) return undefined;
      out.set(f, Buffer.from(m.text, "utf8"));
    }
    return out;
  }

  /**
   * The files to merge for the head; undefined when it left the queue or a
   * Director case started (the item waits aside until it is decided).
   */
  private rebase(it: Item): FileMap | undefined {
    const c = it.change;
    const moved = this.moved(c);
    if (!moved.length) return c.files;
    const live = (f: string) => readOrNull(join(this.o.liveDir, f));
    // A decision stays good while the moved files still hold what the Director saw.
    if (it.resolved && [...it.resolved.seen].every(([f, b]) => eq(live(f), b)) && moved.every((f) => it.resolved!.seen.has(f))) return it.resolved.files;
    delete it.resolved;
    // The decision no longer applies (the files moved again): a new case or the worker takes over.
    this.decided(it, "withdrawn", "the files changed again before it went live");
    const newBase = this.version;
    const rework = (reason: string) => {
      this.stats.reworked++;
      this.settle([it], { status: "rework", newBase, files: moved, reason });
      return undefined;
    };
    // T-96: when every moved file was last written by another lane's change of the other kind (plan vs a
    // friend's ask) and the two touch separate lines, merge here (the candidate is gated again below) instead
    // of a whole new worker run (platformer check runs 3 and 4: 4-6 min per redo). Any other mover keeps its rule.
    const ws = moved.map((f) => this.writers.get(f));
    if (ws.every((w) => w && w.laneId !== c.laneId && w.kind && w.kind !== c.kind)) {
      const merged = this.mergeOnTop(c, moved);
      if (merged) {
        this.log(`${c.id}: merged on top of ${[...new Set(ws.map((w) => `"${w!.title}"`))].join(", ")} (${moved.join(", ")}, separate lines)`);
        return merged;
      }
    }
    // Who moved each file: the last merged writer, else another lane's Board claim.
    const claims = this.o.claims?.() ?? [];
    const movers = new Map<string, { id: string; laneId: string; ownerId?: string; title: string }>();
    for (const f of moved) {
      const w = this.writers.get(f);
      if (w) {
        // Its own lane moved it: the lane's worker redoes it on the new base.
        if (w.laneId === c.laneId) return rework(`${moved.join(", ")} changed since ${c.baseVersion} (by this lane's "${w.title}"); redo the change on ${newBase}`);
        // T-94: a friend's call-out or request against the plan's own work (or the other way round) is no
        // disagreement between people: both are wanted, so the later one is redone on top. (Live party run
        // 10: "add a big coin" was parked after a timeout because a plan task had edited the same files.)
        if (w.kind && w.kind !== c.kind) return rework(`${moved.join(", ")} changed live (by "${w.title}"); redo the change on ${newBase}`);
        movers.set(w.laneId, w);
        continue;
      }
      const cl = claims.find((x) => x.laneId !== c.laneId && x.taskId !== c.id && pathsOverlap(x.path, f));
      if (!cl) return rework(`${moved.join(", ")} changed since ${c.baseVersion}; redo the change on ${newBase}`);
      if (!movers.has(cl.laneId)) movers.set(cl.laneId, { id: cl.taskId, laneId: cl.laneId, ownerId: cl.ownerId ?? this.o.laneOwner?.(cl.laneId), title: `task ${cl.taskId}` });
    }
    const [other] = movers.values();
    if (!this.o.director) return rework(`${moved.join(", ")} changed live (by "${other!.title}"); redo the change on ${newBase}`);
    if (movers.size > 1) {
      // Several lanes moved these files: no one pair to ask; redo on top of all of them.
      return rework(`${moved.join(", ")} changed live in ${movers.size} other lanes; redo the change on ${newBase}`);
    }
    this.stats.conflicts++;
    const seen: FileMap = new Map(moved.map((f) => [f, live(f)]));
    const kase: ConflictCase = {
      change: { id: c.id, laneId: c.laneId, ownerId: c.ownerId, title: c.title },
      live: { id: other!.id, laneId: other!.laneId, ownerId: other!.ownerId, title: other!.title },
      files: moved.map((f) => ({ path: f, base: c.base.get(f) ?? null, live: seen.get(f) ?? null, change: c.files.get(f) ?? null })),
      changeFiles: new Map(c.files),
      changeBase: new Map(c.base),
      liveVersion: this.version,
    };
    it.state = "director";
    it.caseFiles = moved;
    // Never give up before the resolver's own (host) timeout has run out.
    const most = this.o.director.maxDecisionMs?.();
    const timeoutMs = Math.max(this.o.directorTimeoutMs ?? 15 * 60_000, most === undefined ? 0 : most + 60_000);
    let timer: NodeJS.Timeout | undefined;
    const timedOut = new Promise<"timeout">((r) => {
      // Not unref'd: a pending Director case is real work the process waits for.
      timer = setTimeout(() => r("timeout"), timeoutMs);
    });
    // T-51c: the resolver hears when the queue stops waiting (timeout, replaced), so a late decision offers nothing.
    const abort = (it.abort = new AbortController());
    const decision = this.o.director.resolve(kase, abort.signal);
    // T-51b: a decision that arrives for a change no longer waiting for it never becomes final.
    const orphan = (why: string) =>
      void decision.then(
        (res) => res.decision && this.o.director?.settled?.(res.decision.id, "withdrawn", why),
        () => undefined,
      );
    it.deciding = Promise.race([decision, timedOut])
      .then((res) => {
        if (!this.items.includes(it)) return orphan("the change left the queue while it was being decided");
        if (res === "timeout") {
          abort.abort();
          orphan("the queue stopped waiting for the decision");
          return void rework(`the Director had no answer in ${Math.round(timeoutMs / 60_000)} min about ${moved.join(", ")}; redo the change on ${this.version}`);
        }
        // Guard: rebase already clears an earlier decision before a case reopens, so this is normally a no-op.
        this.decided(it, "withdrawn", "it was decided again");
        if ("merged" in res) {
          const files = new Map(c.files);
          for (const [f, d] of res.merged) files.set(f, d);
          c.resolvedBy = res.reason;
          it.resolved = { files, seen };
          if (res.decision) it.decisionId = res.decision.id;
          this.log(`director merged ${c.id} with ${other!.id}: ${res.reason}`);
        } else if (res.winner === "live") {
          // T-51: a change only leaves the queue as lost with a decision record and a parked copy.
          const d = res.decision;
          const parkedId = d?.parked.find((id) => id === d.undo) ?? d?.parked[0];
          if (!d || !parkedId) return void rework(`the Director kept "${other!.title}" without recording a decision; redo the change on ${this.version}`);
          this.settle([it], { status: "conflict-lost", winner: other!.id, reason: res.reason, decisionId: d.id, parkedId });
        } else {
          c.resolvedBy = res.reason;
          // Only the files of this case are taken over; any other file applies cleanly.
          it.resolved = { files: c.files, seen };
          if (res.decision) it.decisionId = res.decision.id;
          this.log(`director: ${c.id} wins over ${other!.id}: ${res.reason}`);
        }
      })
      .catch((e: Error) => {
        if (this.items.includes(it)) rework(`the Director failed (${e.message}); redo the change on ${this.version}`);
      })
      .finally(() => {
        clearTimeout(timer);
        if (it.abort === abort) delete it.abort;
        delete it.deciding;
        delete it.caseFiles;
        if (it.state === "director") it.state = "waiting";
        this.emit();
        void this.kick();
      });
    this.emit();
    return undefined;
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
    // Cache passes and build failures; a playtest or reviewer failure may be a one-off (timeouts, API errors).
    if (report.accepted || report.failedGate === "build") this.cache.set(key, report);
    return { report, cached: false };
  }

  private settle(items: Item[], outcome: Outcome): void {
    for (const it of items) {
      if (!this.items.includes(it)) continue;
      this.items = this.items.filter((x) => x !== it);
      it.abort?.abort();
      // Fairness: a merge overtakes every change that arrived earlier and is still waiting.
      if (outcome.status === "merged") for (const w of this.items) if (w.seq < it.seq) w.overtaken++;
      if (outcome.status === "merged") this.stats.merged++;
      else if (outcome.status === "rejected" || outcome.status === "conflict-lost") this.stats.rejected++;
      this.log(`${it.change.id}: ${outcome.status}${"reason" in outcome ? ` (${outcome.reason})` : ""}`);
      const why = "reason" in outcome ? outcome.reason : outcome.status;
      this.decided(it, outcome.status === "merged" ? "live" : outcome.status === "rejected" ? "failed" : "withdrawn", why);
      try {
        this.o.onOutcome?.(it.change, outcome);
      } catch (e) {
        this.log(`onOutcome threw: ${(e as Error).message}`);
      }
      it.resolve(outcome);
    }
    this.emit();
  }

  /** T-51b: tells the resolver how a decision that kept this change ended (once). */
  private decided(it: Item, how: "live" | "failed" | "withdrawn", why: string): void {
    const id = it.decisionId;
    if (!id) return;
    delete it.decisionId;
    try {
      this.o.director?.settled?.(id, how, why);
    } catch (e) {
      this.log(`director.settled threw: ${(e as Error).message}`);
    }
  }

  /** Runs fn while holding the live-folder lock (copyLive waits for it). */
  private async exclusive<T>(fn: () => Promise<T>): Promise<T> {
    let done!: () => void;
    const p = new Promise<void>((r) => (done = r));
    const prev = this.writing;
    this.writing = p;
    await prev;
    try {
      return await fn();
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
