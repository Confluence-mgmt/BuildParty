/**
 * LiveReload (T-20, decision 0020): puts a merged change into a party's
 * running world, within seconds, without anyone leaving the game.
 *
 *   const lr = new LiveReload({ godot, workDir, patchDir, patchUrl, host, notice, statusLine });
 *   new LocalGameHost({ ..., reload: lr.hook() });     // flags and folders per launch
 *   await lr.track(partyId, { gameSlug, dir, version }) // the base build
 *   await host.start({ partyId, gameSlug, version })
 *   // after each harness merge (HarnessOptions.onMerged):
 *   const r = await lr.apply({ partyId, gameDir, version, who, task })
 *
 * apply() diffs the merged game against what is live and picks a path:
 * - live: export the changed files as a .pck patch (plus an undo pack of the
 *   files they replace), hand both to the game server's Reload addon, which
 *   loads the patch, re-instances the world with its state and tells every
 *   client to do the same. A patch the server cannot load is undone there.
 * - restart: copy and import the new build, snapshot the world, start the new
 *   build with the snapshot; clients show "world updating..." and come back.
 *   If the new build does not come up, or does not stay up for the settle
 *   window (T-20c, decision 0020c), the old one starts again from the same
 *   snapshot and nothing is committed.
 * Every reload ends with a Board notice and a status line (what changed, who
 * asked, how long); a failed one also with a line in the failure log for the
 * debugger (docs/debug-log.md rows are added once a fix is verified).
 */
import { randomBytes } from "node:crypto";
import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import type { GameInfo, ReloadHook, StartRequest, StartResult } from "../../gamehost/src/index.ts";
import { classify, type Classification, type ReloadPath } from "./classify.ts";
import { Control, readJson, writeJsonAtomic, type ControlResult } from "./control.ts";
import { diffGames, resourceOf, type GameDiff } from "./diff.ts";
import { ROOT_SKIP } from "./pack.ts";
import { godotEngine } from "../../engines/godot/adapter.ts";
import type { LiveReloadHooks } from "../../engines/types.ts";

export interface PatchInfo {
  id: string;
  /** What clients download. */
  url: string;
  sha256: string;
  /** res:// paths in the patch. */
  files: string[];
  /** Server-side paths. */
  pck: string;
  undo: string;
}

export interface ReloadRequest {
  partyId: string;
  /** The game folder after the merge. */
  gameDir: string;
  /** A label for the new build (a commit, "v7"): a restart runs it under this name. */
  version: string;
  /** Who asked for the change (shown in the notice). */
  who?: string;
  /** The task, in plain words. */
  task?: string;
  /** The Board task (shown in party events, used to tell its call-out it is live). */
  taskId?: string;
  /**
   * T-20b: when the reload fails, put gameDir's changed files back to what
   * is live (changed and removed files restored, added files deleted), so the
   * folder matches the world again and a later change never resends the
   * broken file. For callers that merged into gameDir themselves (the app's
   * harness runs); the merge queue puts its own folder back.
   */
  revertOnFailure?: boolean;
  /**
   * The change's own files (relative to gameDir). With revertOnFailure only
   * these are put back, so another change merged into the folder meanwhile
   * (not live yet) stays. Default: everything that differs from what is live.
   */
  files?: string[];
}

/** What a reload is about to do (before it builds anything). */
export interface ReloadStart {
  path: "live" | "restart";
  files: string[];
  reasons: string[];
  /** Plain words: the files, or the first reason for a restart. */
  what: string;
}

export interface ReloadResult {
  ok: boolean;
  path: ReloadPath;
  /** From the start of apply() to every client on the new version (or the timeout). */
  ms: number;
  /** Building the patch (or copying and importing the new build). */
  buildMs: number;
  files: string[];
  reasons: string[];
  /** True when no world was running: the change waits for the next start. */
  queued?: boolean;
  /** Clients that did not confirm in time (they reconnect and catch up). */
  lagging?: number;
  error?: string;
  rolledBack?: boolean;
  patch?: string;
  /** The change is live but the world's state did not fit it: the world started fresh. */
  stateLost?: boolean;
  /** Plain words for what changed (as in the notice). */
  what?: string;
  /** The world's version after this reload: the new one, or (failed) the one it went back to. */
  version?: string;
  /** T-20b: the game folder's change was put back to the live version (revertOnFailure). */
  reverted?: boolean;
  /** T-20b: files not put back because a newer change wrote them meanwhile. */
  keptNewer?: string[];
}

interface Party {
  gameSlug: string;
  /** The version the game server runs (its base build). */
  base: string;
  /** Immutable, imported build folders by version. */
  dirs: Map<string, string>;
  /** Mirror of what is live (base plus patches): diffs and undo packs come from here. */
  tree: string;
  patches: PatchInfo[];
  control?: Control;
  restore?: { version: string; file: string };
  /** A patch request timed out and the server's version is unknown: the next change restarts. */
  unsure?: string;
  queue: Promise<unknown>;
  /** T-96: the base a restart in progress moves to (its build is ready; the world may already tell clients). */
  next?: string;
}

export interface LiveReloadOptions {
  godot: string;
  /** T-34: the engine's live-reload hooks (default: the Godot adapter's, with `godot`). */
  engine?: LiveReloadHooks;
  /** Build copies, the live mirror, undo packs and snapshots. */
  workDir: string;
  /** Patch files clients download: <patchDir>/<partyId>/<id>.pck. */
  patchDir: string;
  /** The URL a client fetches a patch file from (absolute, or a path on the play page's origin). */
  patchUrl: (partyId: string, file: string) => string;
  host: { start(req: StartRequest): Promise<StartResult>; status(partyId: string): GameInfo | undefined };
  /** Board notice (plain words, one per reload). */
  notice?: (partyId: string, text: string) => void;
  /** Status line (short; "updating...", then the outcome). */
  statusLine?: (partyId: string, line: string) => void;
  /** JSON lines, one per failed reload, for the debugger. */
  failureLog?: string;
  /**
   * Called when a reload reached the running world (not when it was queued
   * for a world that is off). The app wiring calls
   * `agents.callouts.worldUpdated()` here, with the call-out router's
   * `waitForWorld: true`, so "Fixed, take a look!" waits for the world (T-21).
   */
  onUpdated?: (partyId: string, req: ReloadRequest, result: ReloadResult) => unknown;
  /** Called when a reload fails (mark the task failed). */
  onFailed?: (partyId: string, req: ReloadRequest, result: ReloadResult) => void;
  /** T-20b: a reload starts (after it chose its path, before it builds): the party's world.reloading event. */
  onReloading?: (partyId: string, req: ReloadRequest, start: ReloadStart) => void;
  /** T-20b: a reload that called onReloading is over (after its notice, onUpdated or onFailed). */
  onSettled?: (partyId: string, req: ReloadRequest, result: ReloadResult) => void;
  /** How long the game server may take to apply a patch (clients included). Default 45 s. */
  applyTimeoutMs?: number;
  /** How long a restart may take until clients are back. Default 30 s. */
  restartTimeoutMs?: number;
  /**
   * T-20c: how long a restarted build must stay healthy (host running, no
   * crash restart, its status still fresh and on the new base) after it
   * first answers the readiness probe, before the restart counts as ok and
   * the new base is committed. Kubernetes' minReadySeconds. Default 3 s.
   */
  restartSettleMs?: number;
}

/** T-20c: a restarted build whose status file has not changed for this long has stopped answering (it writes every 0.25 s). */
const STATUS_STALE_MS = 2_000;

/** What waitBack() found: back (maybe with players still on their way) or not, and why. */
type Back = { ok: true; lagging?: number } | { ok: false; why: string };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function copyBuild(from: string, to: string): void {
  rmSync(to, { recursive: true, force: true });
  mkdirSync(dirname(to), { recursive: true });
  cpSync(from, to, { recursive: true, filter: (src) => !ROOT_SKIP.has(relative(from, src)) });
}

export function describe(files: string[], reasons: string[]): string {
  const names = files.map((f) => f.replace(/^res:\/\//, ""));
  const shown = names.slice(0, 3).join(", ") + (names.length > 3 ? ` and ${names.length - 3} more` : "");
  return reasons.length ? `${reasons[0]}${reasons.length > 1 ? ` (+${reasons.length - 1})` : ""}` : shown || "no files";
}

const secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

/**
 * Puts a game folder's changed files back to the live mirror; true when it
 * could. Only files that still hold the bytes this reload took (`taken`):
 * a file changed again meanwhile belongs to a newer change and stays.
 */
function revert(gameDir: string, tree: string, taken: Map<string, Buffer | null>, skipped: string[]): boolean {
  try {
    for (const [f, bytes] of taken) {
      const cur = readOrNull(join(gameDir, f));
      if (!sameBytes(cur, bytes)) {
        skipped.push(f);
        continue;
      }
      const live = join(tree, f);
      if (existsSync(live)) {
        mkdirSync(dirname(join(gameDir, f)), { recursive: true });
        cpSync(live, join(gameDir, f));
      } else rmSync(join(gameDir, f), { force: true });
    }
    return true;
  } catch {
    return false;
  }
}

function readOrNull(file: string): Buffer | null {
  try {
    return readFileSync(file);
  } catch {
    return null;
  }
}

const sameBytes = (a: Buffer | null, b: Buffer | null) => (a === null || b === null ? a === b : a.equals(b));

export class LiveReload {
  private parties = new Map<string, Party>();
  private readonly applyTimeoutMs: number;
  private readonly restartTimeoutMs: number;
  private readonly restartSettleMs: number;
  private readonly engine: LiveReloadHooks;

  constructor(private readonly o: LiveReloadOptions) {
    this.engine = o.engine ?? godotEngine({ godot: o.godot }).liveReload;
    this.applyTimeoutMs = o.applyTimeoutMs ?? 45_000;
    this.restartTimeoutMs = o.restartTimeoutMs ?? 30_000;
    this.restartSettleMs = o.restartSettleMs ?? 3_000;
    mkdirSync(o.workDir, { recursive: true });
    mkdirSync(o.patchDir, { recursive: true });
  }

  /** Pass to LocalGameHost({ reload }): the folder each version runs from and the Reload flags. */
  hook(): ReloadHook {
    return {
      projectDir: (partyId, _slug, version) => this.parties.get(partyId)?.dirs.get(version),
      args: ({ partyId, version, dataDir }) => {
        const p = this.parties.get(partyId);
        if (!p || !p.dirs.has(version)) return [];
        const dir = join(dataDir, "reload");
        p.control = new Control(dir);
        const args = [`--reload-dir=${dir}`, `--reload-base=${version}`];
        if (version === p.base && p.patches.length) args.push(`--reload-patches=${this.patchesFile(partyId)}`);
        if (p.restore?.version === version) {
          args.push(`--reload-restore=${p.restore.file}`);
          rmSync(join(dir, "restored.json"), { force: true }); // written again once this launch restored it
          p.restore = undefined;
        }
        return args;
      },
      // T-26c: the sandboxed server sees only its own party's packs, patch list and snapshot folder.
      dirs: (partyId) => {
        const work = join(this.o.workDir, partyId);
        const packs = join(this.o.patchDir, partyId);
        const snaps = join(work, "snapshots");
        for (const d of [work, packs, snaps]) mkdirSync(d, { recursive: true });
        return { read: [work, packs], write: [snaps] };
      },
    };
  }

  /** What a party's world runs: its base build and the patches on top. */
  version(partyId: string): { base: string; patches: string[] } | undefined {
    const p = this.parties.get(partyId);
    return p ? { base: p.base, patches: p.patches.map((x) => x.id) } : undefined;
  }

  /** T-26: the imported build folder of one of a party's versions (default: its base), for its web export. */
  buildDir(partyId: string, version?: string): string | undefined {
    const p = this.parties.get(partyId);
    return p ? p.dirs.get(version ?? p.base) : undefined;
  }

  /** T-26: the party's base builds in the order they were made (a failed restart's build stays listed: see version() for the one the world runs). */
  bases(partyId: string): string[] {
    return [...(this.parties.get(partyId)?.dirs.keys() ?? [])];
  }

  /**
   * T-96: the base a restart in progress moves to, until it is committed or rolled back.
   * The restarted server tells clients its base before the restart is committed, so a
   * web page may ask for that build early.
   */
  restartingTo(partyId: string): string | undefined {
    return this.parties.get(partyId)?.next;
  }

  /** One label for what a party's world runs: "v3", or "v3+2" with two live patches. */
  label(partyId: string): string | undefined {
    const p = this.parties.get(partyId);
    return p ? (p.patches.length ? `${p.base}+${p.patches.length}` : p.base) : undefined;
  }

  /** The game a tracked party's world runs. */
  game(partyId: string): string | undefined {
    return this.parties.get(partyId)?.gameSlug;
  }

  /** The base build a party's world starts from (copied and imported here). */
  async track(partyId: string, b: { gameSlug: string; dir: string; version: string }): Promise<void> {
    const vdir = await this.installBuild(partyId, b.dir, b.version);
    const tree = join(this.o.workDir, partyId, "tree");
    copyBuild(vdir, tree);
    this.parties.set(partyId, {
      gameSlug: b.gameSlug,
      base: b.version,
      dirs: new Map([[b.version, vdir]]),
      tree,
      patches: [],
      queue: Promise.resolve(),
    });
  }

  /** T-26: resolves once the party's running and queued reloads are done (call before forget()). */
  async settled(partyId: string): Promise<void> {
    for (;;) {
      const q = this.parties.get(partyId)?.queue;
      if (!q) return;
      await q.catch(() => undefined);
      if (this.parties.get(partyId)?.queue === q) return;
    }
  }

  /** Drops a party's builds and patches. Wait for settled() first: a reload still running uses them. */
  forget(partyId: string): void {
    this.parties.delete(partyId);
    rmSync(join(this.o.workDir, partyId), { recursive: true, force: true });
    rmSync(join(this.o.patchDir, partyId), { recursive: true, force: true });
  }

  /** Puts a merged change into the party's world (one reload at a time per party). */
  apply(req: ReloadRequest): Promise<ReloadResult> {
    const p = this.parties.get(req.partyId);
    if (!p) return Promise.reject(new Error(`party ${req.partyId} has no tracked world (call track() first)`));
    const run = p.queue.then(() => this.applyNow(p, req));
    p.queue = run.catch(() => undefined);
    return run;
  }

  private async applyNow(p: Party, req: ReloadRequest): Promise<ReloadResult> {
    const t0 = Date.now();
    const d = diffGames(p.tree, req.gameDir);
    // What this reload takes from the folder (its own files when the caller names them).
    const own = req.files ? new Set(req.files.map((f) => f.replace(/^res:\/\//, ""))) : undefined;
    const taken = new Map<string, Buffer | null>();
    if (req.revertOnFailure) {
      for (const f of [...d.changed, ...d.added, ...d.removed]) {
        if (!own || own.has(f) || own.has(resourceOf(f, req.gameDir))) taken.set(f, readOrNull(join(req.gameDir, f)));
      }
    }
    const c = classify(d, p.tree, req.gameDir);
    if (p.unsure && c.path === "live") {
      c.path = "restart";
      c.reasons.push(`the world's version is unknown (${p.unsure})`);
    }
    const base: ReloadResult = { ok: true, path: c.path, ms: 0, buildMs: 0, files: c.files, reasons: c.reasons };
    if (c.path === "none") return { ...base, ms: Date.now() - t0 };
    const what = describe(c.files, c.reasons);
    this.o.statusLine?.(req.partyId, `Updating the world: ${what}...`);
    try {
      this.o.onReloading?.(req.partyId, req, { path: c.path, files: c.files, reasons: c.reasons, what });
    } catch {
      /* a listener never stops a reload */
    }
    let r: ReloadResult;
    try {
      r = c.path === "live" ? await this.live(p, req, d, c, t0) : await this.restart(p, req, c, t0);
    } catch (e) {
      r = { ...base, ok: false, ms: Date.now() - t0, error: (e as Error).message };
    }
    r.what = what;
    r.version = this.label(req.partyId);
    try {
      if (!r.ok && req.revertOnFailure) {
        const skipped: string[] = [];
        r.reverted = revert(req.gameDir, p.tree, taken, skipped);
        if (skipped.length) r.keptNewer = skipped;
      }
      this.report(req, r);
    } finally {
      try {
        this.o.onSettled?.(req.partyId, req, r);
      } catch {
        /* a listener never fails a reload */
      }
    }
    return r;
  }

  private async live(p: Party, req: ReloadRequest, d: GameDiff, c: Classification, t0: number): Promise<ReloadResult> {
    // T-20b: 128 random bits, so a patch's name can't be guessed from the version.
    const id = `p${p.patches.length + 1}-${randomBytes(16).toString("hex")}`;
    const pck = join(this.o.patchDir, req.partyId, `${id}.pck`);
    const undoFile = join(this.o.workDir, req.partyId, "undo", `${id}.pck`);
    const scratchRoot = join(this.o.workDir, "scratch");
    const [patch, undo] = await Promise.all([
      this.engine.pack({ gameDir: req.gameDir, files: c.files, outFile: pck, scratchRoot }),
      c.undoFiles.length ? this.engine.pack({ gameDir: p.tree, files: c.undoFiles, outFile: undoFile, scratchRoot }) : undefined,
    ]);
    const buildMs = Date.now() - t0;
    const info: PatchInfo = { id, url: this.o.patchUrl(req.partyId, `${id}.pck`), sha256: patch.sha256, files: c.files, pck, undo: undo?.file ?? "" };
    const out: ReloadResult = { ok: true, path: "live", ms: 0, buildMs, files: c.files, reasons: [], patch: id };
    if (!this.running(req.partyId, p)) {
      this.accept(p, req, d, info);
      return { ...out, ms: Date.now() - t0, queued: true };
    }
    let res: ControlResult;
    try {
      res = await p.control!.request({ action: "patch", patch: info }, this.applyTimeoutMs);
    } catch (e) {
      // Too slow: the server may still have taken it. Its status says.
      const v = p.control!.status()?.version;
      if (v?.base === p.base && v.patches.includes(id)) {
        this.accept(p, req, d, info);
        return { ...out, ms: Date.now() - t0, lagging: undefined };
      }
      p.unsure = (e as Error).message;
      throw e;
    }
    if (!res.ok) {
      // The undo pack did not load either: what the server runs is unknown,
      // so the next change takes the restart path.
      if (typeof res.undo_error === "string" && res.undo_error !== "") p.unsure = `undo failed: ${res.undo_error.split("\n")[0]}`;
      return { ...out, ok: false, ms: Date.now() - t0, error: res.error ?? "the patch did not load", rolledBack: res.rolled_back === true };
    }
    this.accept(p, req, d, info);
    const clients = (res.clients ?? {}) as Record<string, boolean>;
    const resync = Array.isArray(res.resync) ? res.resync.length : 0;
    const lagging = Object.values(clients).filter((v) => v !== true).length + resync;
    return { ...out, ms: Date.now() - t0, lagging, ...(res.state_restored === false ? { stateLost: true } : {}) };
  }

  private async restart(p: Party, req: ReloadRequest, c: Classification, t0: number): Promise<ReloadResult> {
    // T-20c review: the host would keep the running launch and its old control
    // files (restored.json) could pass the readiness check.
    if (req.version === p.base) throw new Error(`the world already runs ${req.version}: a restart needs a new version label`);
    const prev = { base: p.base, patches: p.patches };
    const vdir = await this.installBuild(req.partyId, req.gameDir, req.version);
    p.dirs.set(req.version, vdir);
    p.next = req.version;
    try {
      return await this.restartTo(p, req, c, t0, prev, vdir);
    } finally {
      p.next = undefined;
    }
  }

  private async restartTo(p: Party, req: ReloadRequest, c: Classification, t0: number, prev: { base: string; patches: PatchInfo[] }, vdir: string): Promise<ReloadResult> {
    const buildMs = Date.now() - t0;
    const out: ReloadResult = { ok: true, path: "restart", ms: 0, buildMs, files: c.files, reasons: c.reasons };
    const commit = () => {
      p.base = req.version;
      p.patches = [];
      p.unsure = undefined;
      this.writePatches(req.partyId, p);
      copyBuild(vdir, p.tree);
    };
    if (!this.running(req.partyId, p)) {
      commit();
      return { ...out, ms: Date.now() - t0, queued: true };
    }
    const snap = join(this.o.workDir, req.partyId, "snapshots", `${Date.now()}.json`);
    mkdirSync(dirname(snap), { recursive: true });
    const before = p.control!.status();
    const players = before?.players ?? 0;
    let res: ControlResult;
    try {
      res = await p.control!.request({ action: "restart", base: req.version, state_out: snap }, 10_000);
    } catch (e) {
      // The server may already have told clients it restarts: let them go on.
      await p.control!.request({ action: "resume" }, 5_000).catch(() => undefined);
      throw new Error(`could not snapshot the world: ${(e as Error).message}`);
    }
    if (!res.ok) throw new Error(`could not snapshot the world: ${res.error ?? "unknown"}`);
    p.restore = { version: req.version, file: snap };
    // Each launch has its own control folder (see hook()): look there.
    const restoredFile = () => (p.control ? join(p.control.dir, "restored.json") : "");
    const deadline = Date.now() + this.restartTimeoutMs;
    let back: Back;
    try {
      await this.o.host.start({ partyId: req.partyId, gameSlug: p.gameSlug, version: req.version, keepToken: true });
      back = await this.waitBack(req.partyId, p, req.version, players, deadline, restoredFile);
    } catch (e) {
      back = { ok: false, why: `the new build did not start: ${(e as Error).message}` };
    }
    // T-20c: only a build that is truly back is committed. A host that merely
    // says "running" (its port answered once) is not enough: a build that
    // listens and dies a second later would be announced live on a broken base.
    if (back.ok) {
      if (back.lagging) out.lagging = back.lagging;
      const restored = restoredFile() ? readJson<{ ok: boolean }>(restoredFile()) : undefined;
      // No answer counts as lost: the new build never restored the snapshot.
      if (restored?.ok !== true) out.stateLost = true;
      commit();
      return { ...out, ms: Date.now() - t0 };
    }
    // The new build did not come up, or did not stay up: the previous one again, from the same snapshot.
    const error = back.why;
    p.restore = { version: prev.base, file: snap };
    await this.o.host.start({ partyId: req.partyId, gameSlug: p.gameSlug, version: prev.base, keepToken: true }).catch(() => undefined);
    return { ...out, ok: false, ms: Date.now() - t0, error, rolledBack: true };
  }

  /**
   * T-20c: whether a restarted build is back, in two steps.
   * 1. Ready (by `deadline`): the host says running with no crash restart
   *    since our start, and the build's own Reload status reports `version`
   *    and the snapshot was restored (restored.json). That is the readiness
   *    probe; the host's port check alone is not.
   * 2. Settled: it stays that way for restartSettleMs (status still fresh,
   *    same base, no exit, no crash restart). Meanwhile, and until the
   *    deadline, the players who were in come back; any still missing then
   *    are `lagging` (they reconnect on their own) and never fail a healthy build.
   * Any exit, crash restart or stale status before that is a failed restart.
   */
  private async waitBack(partyId: string, p: Party, version: string, players: number, deadline: number, restoredFile: () => string): Promise<Back> {
    const host = () => this.o.host.status(partyId);
    const crashed = (h: GameInfo | undefined) => h !== undefined && (h.status === "crashed" || h.restarts > 0);
    const why = (h: GameInfo | undefined, when: string) => `the new build ${when}${h?.error ? ` (${h.error})` : ""}`;
    let s = p.control?.status();
    for (;;) {
      const h = host();
      if (crashed(h)) return { ok: false, why: why(h, "crashed while starting") };
      s = p.control?.status();
      if (h?.status === "running" && h.version === version && s?.version?.base === version && existsSync(restoredFile())) break;
      if (Date.now() >= deadline) {
        const said = h?.status === "running" ? "the host says running, but it never answered the readiness check" : `the host says ${h?.status ?? "nothing"}`;
        return { ok: false, why: `the new build did not come back within ${secs(this.restartTimeoutMs)} (${said})` };
      }
      await sleep(50);
    }
    const readyAt = Date.now();
    let lastT = s.t;
    let lastTAt = readyAt;
    for (;;) {
      await sleep(50);
      const now = Date.now();
      const h = host();
      const up = secs(now - readyAt);
      if (crashed(h)) return { ok: false, why: why(h, `crashed ${up} after it came up`) };
      if (h?.status !== "running" || h.version !== version) return { ok: false, why: why(h, `stopped ${up} after it came up (the host says ${h?.status ?? "nothing"})`) };
      s = p.control?.status();
      if (!s || s.version?.base !== version) return { ok: false, why: `the new build stopped reporting ${version} ${up} after it came up` };
      if (s.t !== lastT) {
        lastT = s.t;
        lastTAt = now;
      } else if (now - lastTAt > STATUS_STALE_MS) {
        return { ok: false, why: `the new build stopped answering ${up} after it came up (no status for ${secs(now - lastTAt)})` };
      }
      if (now - readyAt < this.restartSettleMs) continue;
      const missing = Math.max(0, players - (s.current ?? 0));
      if (missing === 0) return { ok: true };
      if (now >= deadline) return { ok: true, lagging: missing };
    }
  }

  private running(partyId: string, p: Party): boolean {
    return this.o.host.status(partyId)?.status === "running" && p.control !== undefined;
  }

  private accept(p: Party, req: ReloadRequest, d: GameDiff, info: PatchInfo): void {
    p.patches.push(info);
    this.writePatches(req.partyId, p);
    // The mirror follows: next diff starts from what is live now.
    for (const f of [...d.changed, ...d.added]) {
      mkdirSync(dirname(join(p.tree, f)), { recursive: true });
      cpSync(join(req.gameDir, f), join(p.tree, f));
    }
    for (const f of d.removed) rmSync(join(p.tree, f), { force: true });
  }

  private patchesFile(partyId: string): string {
    return join(this.o.workDir, partyId, "patches.json");
  }

  /** Server-side list a restarted server (crash restart) loads before the world starts. */
  private writePatches(partyId: string, p: Party): void {
    mkdirSync(join(this.o.workDir, partyId), { recursive: true });
    writeJsonAtomic(this.patchesFile(partyId), { base: p.base, patches: p.patches });
  }

  private async installBuild(partyId: string, dir: string, version: string): Promise<string> {
    const vdir = join(this.o.workDir, partyId, "builds", `${version.replace(/[^\w.-]/g, "_")}-${randomBytes(3).toString("hex")}`);
    copyBuild(dir, vdir);
    if (!existsSync(join(vdir, ".godot", "global_script_class_cache.cfg")) || !existsSync(join(vdir, ".godot", "imported"))) {
      await this.engine.prepare(vdir, `${vdir}.import.log`);
    }
    return vdir;
  }

  private report(req: ReloadRequest, r: ReloadResult): void {
    const what = describe(r.files, r.reasons);
    const by = req.who ? ` (asked by ${req.who}${req.task ? `: "${req.task}"` : ""})` : req.task ? ` ("${req.task}")` : "";
    if (r.ok) {
      const how = r.path === "restart" ? "World restarted on the new version" : "Live update";
      const tail = r.queued
        ? "; the world is off, so it starts with it next time"
        : r.stateLost
          ? "; the world's state did not fit the new version, so the world started fresh"
          : r.lagging
            ? `; ${r.lagging} player(s) are catching up`
            : "";
      this.o.notice?.(req.partyId, `${how} in ${secs(r.ms)}: ${what}${by}${tail}.`);
      this.o.statusLine?.(req.partyId, `${how}: ${what} in ${secs(r.ms)}`);
      if (!r.queued) {
        // A failing hook never turns a reload that went live into a failure.
        try {
          void Promise.resolve(this.o.onUpdated?.(req.partyId, req, r)).catch(() => undefined);
        } catch {
          /* ignored */
        }
      }
      return;
    }
    const kept = r.rolledBack ? "The world went back to the version before it" : "The world kept running";
    this.o.notice?.(req.partyId, `The update ${what}${by} could not go live: ${r.error}. ${kept}; the task goes back to the queue.`);
    this.o.statusLine?.(req.partyId, `Update failed: ${what} (${r.error?.split("\n")[0]})`);
    if (this.o.failureLog) {
      mkdirSync(dirname(this.o.failureLog), { recursive: true });
      appendFileSync(
        this.o.failureLog,
        JSON.stringify({
          at: new Date().toISOString(),
          stage: "hot-reload",
          partyId: req.partyId,
          version: req.version,
          task: req.task,
          who: req.who,
          path: r.path,
          files: r.files,
          signature: (r.error ?? "").split("\n")[0],
          error: r.error,
          rolledBack: r.rolledBack === true,
        }) + "\n",
      );
    }
    this.o.onFailed?.(req.partyId, req, r);
  }
}
