/**
 * T-26: the party's harness runs go through T-23's merge queue (T-20b
 * follow-up 2). The app's harness is a black box (a `harness run` child
 * process, or a test's scripted lane agent), so the queue is wired around it:
 *
 *   1. the run starts from `queue.copyLive()`: a consistent copy of the live
 *      game and its version (never half way through another lane's merge);
 *   2. the harness works on that copy (its own gates run there);
 *   3. what it changed (against the untouched copy) goes to the queue as one
 *      change: the queue rebases it on whatever went live meanwhile, asks the
 *      Director when two lanes edited the same lines, re-checks the merged
 *      tree (`rebaseGate`: a Godot parse check of the changed scripts), writes
 *      the game folder and puts the version live through T-20's LiveReload;
 *   4. a change whose base moved under it ("rework") runs again once on the
 *      new version; a change the world refused is rejected, and the queue
 *      has already put the folder back.
 *
 * Every merged file is claimed for the task's lane on the Board, so the
 * call-out router (T-21) learns which lane owns which file from the work
 * itself and routes a call-out on that thing to that lane.
 */
import { execFile } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { checkPartyProject, godotEnv, type GodotEnv } from "../../gamehost/src/index.ts";
import type { HarnessCall, HarnessOutcome, HarnessRunner } from "../../agents/producer/src/adapter.ts";
import type { GateReport, GateRunner } from "../../harness/src/types.ts";
import { createWorkerCopy } from "../../harness/src/workspace.ts";
import { boardLines, outcomeLine, readTree, type Change, type ConflictResolver, type FileMap, type LiveTarget, type MergeQueue, type Outcome, type QueueView } from "../../mergequeue/src/index.ts";
import type { LiveWorlds } from "./live.ts";

export interface QueuedRunnerOptions {
  partyId: string;
  live: LiveWorlds;
  /** The harness that does the work (on a copy). */
  inner: HarnessRunner;
  /** Worker copies and queue candidates. */
  workDir: string;
  /** Godot for the rebase gate's parse check; without it the rebased tree is accepted as gated. */
  godot?: string;
  /** Call-out fixes jump ahead of features (T-23). */
  kind: (call: HarnessCall) => Change["kind"];
  /** Who asked for a lane's changes, in plain words (the owner's name), for the world's notices. */
  who: (laneId: string) => string | undefined;
  /** Who directs a lane (a member id, or "director"). */
  owner: (laneId: string) => string | undefined;
  /** Board claims (for conflicts with a lane that holds a file). */
  claims: () => { path: string; laneId: string; taskId: string }[];
  /** Board status lines for the queue (position, gate, ETA) and outcomes. */
  status: (agent: string, text: string, pct?: number) => void;
  /** Claims a merged file for the task's lane on the Board. */
  claim: (laneId: string, taskId: string, path: string) => void;
  /** After a version with these tasks' changes is live in the world (call-outs' "Fixed"). */
  onMerged?: (taskIds: string[]) => void;
  /**
   * T-51b: the party's Director for lane disagreements (src/conflicts.ts).
   * Without one, a clash goes back to its worker (T-23's rework).
   */
  director?: ConflictResolver;
  /** Re-runs after a "rework" (the live game moved under the change). Default 1. */
  reworks?: number;
  log?: (line: string) => void;
}

export interface QueuedOutcome extends HarnessOutcome {
  queue?: { outcome: Outcome; files: string[] };
}

/** The harness runner the party's agents use when hot reload is on. */
export function queuedRunner(o: QueuedRunnerOptions): HarnessRunner {
  const log = (l: string) => (o.log ?? (() => undefined))(`[queue ${o.partyId}] ${l}`);
  return async (call) => {
    const q = queueFor(o, call.gameDir, log);
    if ("busy" in q) {
      log(`${call.taskId}: ${q.busy}`);
      return { status: "failed", error: q.busy, failureReport: q.busy };
    }
    const { queue } = q;
    // Counted until the outcome: while it runs, no other party takes this game's queue over.
    const own = ownerOf(o, slugOf(call.gameDir));
    own.inflight.set(o.partyId, (own.inflight.get(o.partyId) ?? 0) + 1);
    try {
      let rework = o.reworks ?? 1;
      for (;;) {
        const dir = mkdtempSync(join(o.workDir, "run-"));
        try {
          const work = join(dir, "work");
          const base = join(dir, "base");
          const baseVersion = await queue.copyLive(work);
          createWorkerCopy(work, base);
          const r = await o.inner({ ...call, gameDir: work });
          if (r.status !== "passed") return r;
          const { files, before } = diff(readTree(base), readTree(work));
          if (files.size === 0) {
            // Nothing a player runs changed: no version to wait for.
            return Object.assign(r, { live: { ok: true, none: true } });
          }
          const change: Change = {
            id: call.taskId,
            laneId: call.laneId,
            kind: o.kind(call),
            title: call.task.slice(0, 200),
            acceptance: call.acceptance,
            baseVersion,
            files,
            base: before,
            ...(o.owner(call.laneId) ? { ownerId: o.owner(call.laneId) } : {}),
          };
          const outcome = await queue.enqueue(change);
          const paths = [...files.keys()];
          log(`${call.taskId}: ${outcome.status}${"reason" in outcome ? ` (${outcome.reason})` : ""}`);
          if (outcome.status === "merged") {
            for (const p of paths) o.claim(call.laneId, call.taskId, p);
            return Object.assign(r, { live: { ok: true }, queue: { outcome, files: paths } });
          }
          if (outcome.status === "rework" && rework-- > 0) continue;
          const error = `the change passed its gates but did not merge: ${outcome.reason}`;
          // The queue says "could not go live: ..." only when the live step itself failed (not a gate).
          const wentLive = outcome.status === "rejected" && outcome.reason.startsWith("could not go live:");
          return {
            ...r,
            status: "failed",
            error,
            failureReport: `${r.failureReport ? `${r.failureReport}\n` : ""}${error}`,
            ...(wentLive ? { live: { ok: false, error: outcome.reason } } : {}),
            queue: { outcome, files: paths },
          } as QueuedOutcome;
        } finally {
          rmSync(dir, { recursive: true, force: true });
        }
      }
    } finally {
      own.inflight.set(o.partyId, (own.inflight.get(o.partyId) ?? 1) - 1);
    }
  };
}

/**
 * Who the game's queue reports to. The queue lives as long as the app (T-20b's
 * registry), one per game folder, and it serves one party: the newest
 * runner options of that party (its agents can be closed and made again
 * when the room is disposed and recreated), never a closed Board link or
 * call-out router. A second party may take a game's queue over only when
 * the first party has no run in flight on it (its changes would otherwise
 * report to the wrong Board and go live in the wrong world); until then its
 * runs fail with a clear reason (two parties writing one folder is T-32's race).
 */
interface GameOwner {
  owner?: QueuedRunnerOptions;
  /** party id -> its runs in flight on this game (from the copy to the queue's outcome). */
  inflight: Map<string, number>;
}
const owners = new WeakMap<object, Map<string, GameOwner>>();

function ownerOf(o: QueuedRunnerOptions, slug: string): GameOwner {
  const games = owners.get(o.live.queues) ?? new Map<string, GameOwner>();
  owners.set(o.live.queues, games);
  const g = games.get(slug) ?? { inflight: new Map() };
  games.set(slug, g);
  return g;
}

const slugOf = (gameDir: string) => gameDir.replace(/\/+$/, "").split("/").at(-1)!;

/** The game's one queue, or why this party can't use it now. */
function queueFor(o: QueuedRunnerOptions, gameDir: string, log: (l: string) => void): { queue: MergeQueue } | { busy: string } {
  const slug = slugOf(gameDir);
  const g = ownerOf(o, slug);
  const owner = g.owner;
  if (owner && owner.partyId !== o.partyId && (g.inflight.get(owner.partyId) ?? 0) > 0) {
    return { busy: `the game ${slug} is being changed by another party right now; only one party at a time can change it` };
  }
  g.owner = { ...o, log };
  const cur = () => g.owner ?? o;
  const queue = o.live.queues.get(slug, () => {
    mkdirSync(o.workDir, { recursive: true });
    return {
      game: slug,
      liveDir: gameDir,
      liveVersion: "v0",
      workDir: join(o.workDir, "queue", slug),
      gates: rebaseGate(o.godot, gameDir, () => {
        const p = cur();
        const b = p.live.lr.game(p.partyId) === slug ? p.live.lr.buildDir(p.partyId) : undefined;
        return b ? join(b, ".godot", "global_script_class_cache.cfg") : undefined;
      }),
      live: { apply: (req) => named(cur().live.liveTarget(cur().partyId), cur().who).apply(req) },
      claims: () => cur().claims(),
      // T-51b: the newest owner party's Director decides (the queue outlives a party's agents),
      // and each decision settles with the Director that made it, even after the owner changed.
      ...(o.director ? { director: directorFor(() => cur().director ?? o.director!) } : {}),
      laneOwner: (laneId) => cur().owner(laneId),
      onView: (v: QueueView) => {
        for (const l of boardLines(v)) cur().status(l.agent, l.text, l.pct);
      },
      onMerged: (_version, changes) => cur().onMerged?.(changes.map((c) => c.id)),
      onOutcome: (c, out) => {
        const l = outcomeLine(c, out);
        cur().status(l.agent, l.text, l.pct);
      },
      versionName: (n) => `m${n}`,
      // A party's lanes are a handful of friends: batch little, keep it moving.
      maxBatch: 3,
      roundEstimateMs: 20_000,
      log: (l) => (cur().log ?? log)(l),
    };
  });
  return { queue };
}

/**
 * The queue's Director: asks the newest owner's resolver and remembers which resolver made
 * each decision, so `settled` reaches it (a room can be recreated while a kept change is in
 * the queue; the new party's resolver has no pending entry for an old decision).
 */
export function directorFor(current: () => ConflictResolver): ConflictResolver {
  const by = new Map<string, ConflictResolver>();
  return {
    resolve: (c) => {
      const d = current();
      return d.resolve(c).then((r) => {
        if (r.decision) by.set(r.decision.id, d);
        return r;
      });
    },
    maxDecisionMs: () => current().maxDecisionMs?.() ?? 0,
    settled: (id, how, why) => {
      const d = by.get(id) ?? current();
      by.delete(id);
      d.settled?.(id, how, why);
    },
  };
}

/** The queue names a version's askers by owner id; the world's notices say their names. */
function named(target: LiveTarget, who: (laneId: string) => string | undefined): LiveTarget {
  return {
    apply: (req) => target.apply({ ...req, who: [...new Set(req.changes.map((c) => who(c.laneId) ?? c.laneId))].join(", ") }),
  };
}

/** Changed files (null = deleted) and what they were before. */
function diff(base: FileMap, work: FileMap): { files: FileMap; before: FileMap } {
  const files: FileMap = new Map();
  const before: FileMap = new Map();
  for (const [f, d] of work) {
    const b = base.get(f);
    if (!b || !b.equals(d!)) {
      files.set(f, d);
      before.set(f, b ?? null);
    }
  }
  for (const [f, b] of base) {
    if (!work.has(f)) {
      files.set(f, null);
      before.set(f, b);
    }
  }
  return { files, before };
}

/** Runs Godot without blocking the party server's event loop; never rejects. */
function godotRun(godot: string, args: string[], timeoutMs: number, env: GodotEnv): Promise<string> {
  return new Promise((res) => {
    // T-26b: party code runs in this editor run: allowlisted env only (no app secrets).
    execFile(godot, args, { encoding: "utf8", timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024, env: env.env }, (err, stdout, stderr) => {
      res(`${stdout ?? ""}${stderr ?? ""}${err && (err as { killed?: boolean }).killed ? "\nParse Error: the Godot check timed out" : ""}`);
    });
  });
}

const CLASS_LINE = /^\s*class_name\s+\w+/m;
const classNameOf = (d: Buffer | null | undefined) => (d ? (d.toString("utf8").match(CLASS_LINE)?.[0].trim() ?? "") : "");

/**
 * The queue's re-check of a rebased tree. The harness already ran the full
 * gates (build, playtest, reviewer) on the change against its own base; what
 * can break on top of other lanes' merges is the code, so this parses every
 * script that differs from the live game with Godot (`--check-only`). Without
 * Godot it accepts (the world's own load is the last check: a patch that
 * fails there is undone).
 *
 * `--check-only` needs Godot's global class cache (`class_name` lookups), which
 * a fresh copy lacks: it comes from the live world's imported build
 * (`classCache`) when no changed script adds, drops or renames a class_name
 * (a class_name change takes the restart path anyway); otherwise the copy is
 * imported first (about 5 s). Godot runs async, so the server keeps serving.
 */
export function rebaseGate(godot: string | undefined, liveDir: string, classCache?: () => string | undefined): GateRunner {
  return {
    async run(input): Promise<GateReport> {
      mkdirSync(input.outDir, { recursive: true });
      input.onGate?.("build");
      const live = readTree(liveDir);
      const copy = readTree(input.copyDir);
      const scripts = [...copy].filter(([f, d]) => f.endsWith(".gd") && !(live.get(f)?.equals(d!) ?? false)).map(([f]) => f);
      const errors: string[] = [];
      // T-26b: refuse editor code (plugins, @tool, GDExtension) before Godot opens the copy.
      const safe = checkPartyProject(input.copyDir);
      if (!safe.ok) {
        writeFileSync(join(input.outDir, "rebase-gate.log"), `${safe.reason}\n`);
        return refused(safe.reason);
      }
      const genv = godot && scripts.length ? godotEnv() : undefined;
      try {
      if (godot && genv && scripts.length) {
        const classesMoved =
          scripts.some((f) => classNameOf(copy.get(f)) !== classNameOf(live.get(f))) ||
          [...live.keys()].some((f) => f.endsWith(".gd") && !copy.has(f) && classNameOf(live.get(f)) !== "");
        const cache = classCache?.();
        // The world's build can be older than the folder (a class_name merged, restart not run yet): every
        // class the folder declares must be in the cache, else import the copy.
        const declared = [...live]
          .filter(([f]) => f.endsWith(".gd"))
          .map(([, d]) => classNameOf(d).replace(/^class_name\s+/, ""))
          .filter(Boolean);
        const cached = cache !== undefined && existsSync(cache) ? readFileSync(cache, "utf8") : undefined;
        if (!classesMoved && cached !== undefined && declared.every((c) => cached.includes(`&"${c}"`))) {
          mkdirSync(join(input.copyDir, ".godot"), { recursive: true });
          copyFileSync(cache!, join(input.copyDir, ".godot", "global_script_class_cache.cfg"));
        } else {
          await godotRun(godot, ["--headless", "--path", input.copyDir, "--import"], 180_000, genv);
        }
        // At most 4 Godots at once (each is 100-200 MB).
        const outs: string[] = new Array(scripts.length);
        let next = 0;
        await Promise.all(
          Array.from({ length: Math.min(4, scripts.length) }, async () => {
            for (let i = next++; i < scripts.length; i = next++)
              outs[i] = await godotRun(godot, ["--headless", "--path", input.copyDir, "--check-only", "--script", `res://${scripts[i]}`], 60_000, genv);
          }),
        );
        // --script mode loads no autoloads, so "Identifier not found: <Autoload>" (a Compile Error) is noise; a parse error is not.
        outs.forEach((out, i) =>
          errors.push(
            ...out
              .split("\n")
              .filter((l) => /Parse Error/.test(l))
              .map((l) => `${scripts[i]}: ${l.trim()}`),
          ),
        );
      }
      } finally {
        genv?.dispose();
      }
      const ok = errors.length === 0;
      const reason = ok ? `${scripts.length} changed script(s) parse on top of the live game${godot ? "" : " (no Godot: not checked)"}` : errors.slice(0, 5).join("\n");
      writeFileSync(join(input.outDir, "rebase-gate.log"), `${reason}\n`);
      const skip = (g: "playtest" | "reviewer") => ({ gate: g, ok: true, reason: "Ran in the lane's harness run on this change." });
      return ok
        ? {
            accepted: true,
            gates: [{ gate: "build", ok: true, reason }, skip("playtest"), skip("reviewer"), { gate: "merge", ok: true, reason: "All gates passed; the change may merge." }],
            screenshots: [],
            usage: { costUsd: 0, turns: 0 },
          }
        : refused(reason);
    },
  };
}

function refused(reason: string): GateReport {
  return { accepted: false, failedGate: "build", reason, gates: [{ gate: "build", ok: false, reason }], screenshots: [], usage: { costUsd: 0, turns: 0 } };
}
