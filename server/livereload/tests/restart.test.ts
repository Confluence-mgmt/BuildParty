// T-20c, no Godot: a restart counts as ok only when the new build is truly
// back: listening (host "running"), answering the readiness probe (its Reload
// status on the new base, still fresh, snapshot restored) and still healthy
// after a settle window. A host that merely says "running" is not enough.
// A mocked game host plays the game server's side of the control folder.
import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import type { GameInfo, StartRequest, StartResult } from "../../gamehost/src/index.ts";
import { MergeQueue } from "../../mergequeue/src/queue.ts";
import { DirectorResolver } from "../../mergequeue/src/director.ts";
import type { Parked } from "../../mergequeue/src/types.ts";
import { change, FakeGates } from "../../mergequeue/tests/helpers.ts";
import { LiveReload, type ReloadResult } from "../src/index.ts";
import { writeJsonAtomic } from "../src/control.ts";

const root = mkdtempSync(join(tmpdir(), "bp-lr-restart-"));
after(() => rmSync(root, { recursive: true, force: true }));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const PARTY = "p1";

function tree(dir: string, files: Record<string, string>): string {
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, f)), { recursive: true });
    writeFileSync(join(dir, f), text);
  }
  return dir;
}

/** An imported-looking game, so tracking it and restarting on it needs no Godot. */
const GAME = {
  "project.godot": "config_version=5\n",
  ".godot/global_script_class_cache.cfg": "list=[]\n",
  ".godot/imported/.keep": "",
  "scripts/a.gd": "extends Node\nconst A := 1\n",
};

/**
 * What a launched build does, from the moment the host starts it:
 * - healthy: answers control requests, writes status every 100 ms, restores the snapshot;
 * - silent: the host's port probe passes ("running") but the Reload addon never answers;
 * - dies: healthy for `aliveMs`, then exits; the host crash-restarts it (status "starting", restarts 1);
 * - hangs: healthy for `aliveMs`, then stops writing its status while the host still says running.
 */
type Behaviour = { kind: "healthy" } | { kind: "silent" } | { kind: "dies"; aliveMs: number } | { kind: "hangs"; aliveMs: number };

class FakeHost {
  info?: GameInfo;
  starts: string[] = [];
  /** Players the healthy build reports back on its version (current). */
  back = 0;
  players = 0;
  private timers: NodeJS.Timeout[] = [];
  private launches = 0;
  lr!: LiveReload;
  constructor(private behaviour: (version: string) => Behaviour) {}

  async start(req: StartRequest): Promise<StartResult> {
    this.stopTimers();
    this.starts.push(req.version);
    const dataDir = join(root, "data", `${req.partyId}-${++this.launches}`);
    const args = this.lr.hook().args({ partyId: req.partyId, gameSlug: req.gameSlug, version: req.version, dataDir } as never);
    const ctl = args.find((a) => a.startsWith("--reload-dir="))!.slice("--reload-dir=".length);
    const restore = args.some((a) => a.startsWith("--reload-restore="));
    this.info = { partyId: req.partyId, gameSlug: req.gameSlug, version: req.version, host: "local", status: "running", url: "", token: "t", restarts: 0 };
    const b = this.behaviour(req.version);
    if (b.kind === "silent") return { url: "", token: "t" };
    let t = 0;
    let seen = 0;
    const tick = setInterval(() => {
      writeJsonAtomic(join(ctl, "status.json"), { t: (t += 100), mode: "server", version: { base: req.version, patches: [] }, players: this.players, current: this.back });
      try {
        const r = JSON.parse(readFileSync(join(ctl, "request.json"), "utf8"));
        if (r.seq > seen) {
          seen = r.seq;
          writeJsonAtomic(join(ctl, `result-${r.seq}.json`), { seq: r.seq, ok: true });
        }
      } catch {
        /* no request yet */
      }
    }, 100);
    this.timers.push(tick);
    if (restore) writeJsonAtomic(join(ctl, "restored.json"), { ok: true });
    if (b.kind === "dies" || b.kind === "hangs") {
      this.timers.push(
        setTimeout(() => {
          clearInterval(tick);
          if (b.kind === "dies") this.info = { ...this.info!, status: "starting", restarts: 1, error: "game server exited (code 3)" };
        }, b.aliveMs),
      );
    }
    return { url: "", token: "t" };
  }

  status(): GameInfo | undefined {
    return this.info ? { ...this.info } : undefined;
  }

  stopTimers(): void {
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
  }
}

let n = 0;
async function rig(behaviour: (version: string) => Behaviour, o: { restartTimeoutMs?: number; restartSettleMs?: number } = {}) {
  const dir = join(root, `rig-${++n}`);
  const host = new FakeHost(behaviour);
  const notices: string[] = [];
  const lr = new LiveReload({
    godot: "/nonexistent/godot",
    workDir: join(dir, "work"),
    patchDir: join(dir, "patches"),
    patchUrl: (p, f) => `/patches/${p}/${f}`,
    host: { start: (r) => host.start(r), status: () => host.status() },
    notice: (_p, t) => notices.push(t),
    restartTimeoutMs: o.restartTimeoutMs ?? 1500,
    restartSettleMs: o.restartSettleMs ?? 800,
  });
  host.lr = lr;
  const base = tree(join(dir, "v1"), GAME);
  await lr.track(PARTY, { gameSlug: "g", dir: base, version: "v1" });
  await host.start({ partyId: PARTY, gameSlug: "g", version: "v1" });
  /** The next build: project.godot changes, so it takes the restart path. */
  const next = (version: string) => {
    const d = join(dir, version);
    cpSync(base, d, { recursive: true });
    writeFileSync(join(d, "project.godot"), `config_version=5\n[input]\n${version}={}\n`);
    return d;
  };
  return { host, lr, notices, next, done: () => host.stopTimers() };
}

test("host says running but the readiness probe never answers: not ok, rolled back, the old base starts again", async () => {
  const r = await rig((v) => (v === "v2" ? { kind: "silent" } : { kind: "healthy" }));
  try {
    const res = await r.lr.apply({ partyId: PARTY, gameDir: r.next("v2"), version: "v2" });
    assert.equal(res.path, "restart");
    assert.equal(res.ok, false, "a host that merely says running is not a world that is back");
    assert.equal(res.rolledBack, true);
    assert.match(res.error ?? "", /did not come back.*readiness/);
    assert.deepEqual(r.lr.version(PARTY), { base: "v1", patches: [] }, "nothing committed");
    assert.deepEqual(r.host.starts, ["v1", "v2", "v1"], "the previous base started again");
    assert.match(r.notices.at(-1) ?? "", /could not go live: .*The world went back to the version before it/);
  } finally {
    r.done();
  }
});

test("ready, then the build dies inside the settle window: not ok, rolled back", async () => {
  const r = await rig((v) => (v === "v2" ? { kind: "dies", aliveMs: 300 } : { kind: "healthy" }));
  try {
    const t0 = Date.now();
    const res = await r.lr.apply({ partyId: PARTY, gameDir: r.next("v2"), version: "v2" });
    assert.equal(res.ok, false);
    assert.equal(res.rolledBack, true);
    assert.match(res.error ?? "", /crashed|exited/);
    assert.ok(Date.now() - t0 < 1500 + 2000, "fails as soon as the crash shows, not at the timeout");
    assert.deepEqual(r.lr.version(PARTY), { base: "v1", patches: [] });
    assert.deepEqual(r.host.starts, ["v1", "v2", "v1"]);
  } finally {
    r.done();
  }
});

test("ready, then the build stops answering while the host still says running: not ok", async () => {
  const r = await rig((v) => (v === "v2" ? { kind: "hangs", aliveMs: 200 } : { kind: "healthy" }), { restartSettleMs: 3000, restartTimeoutMs: 1000 });
  try {
    const res = await r.lr.apply({ partyId: PARTY, gameDir: r.next("v2"), version: "v2" });
    assert.equal(res.ok, false);
    assert.equal(res.rolledBack, true);
    assert.match(res.error ?? "", /stopped answering/);
    assert.deepEqual(r.lr.version(PARTY), { base: "v1", patches: [] });
  } finally {
    r.done();
  }
});

test("healthy through the settle window: ok and committed, never before the window ends", async () => {
  const r = await rig(() => ({ kind: "healthy" }));
  try {
    const t0 = Date.now();
    const res = await r.lr.apply({ partyId: PARTY, gameDir: r.next("v2"), version: "v2" });
    assert.equal(res.ok, true, res.error);
    assert.equal(res.lagging, undefined);
    assert.ok(Date.now() - t0 >= 800, "waited out the settle window");
    assert.deepEqual(r.lr.version(PARTY), { base: "v2", patches: [] });
    assert.deepEqual(r.host.starts, ["v1", "v2"]);
  } finally {
    r.done();
  }
});

test("T-96: while the restart runs, restartingTo names its base (web pages may load it); cleared when it commits or rolls back", async () => {
  for (const kind of ["healthy", "silent"] as const) {
    const r = await rig((v) => (v === "v2" ? { kind } : { kind: "healthy" }));
    try {
      assert.equal(r.lr.restartingTo(PARTY), undefined);
      const seen: (string | undefined)[] = [];
      const watch = setInterval(() => seen.push(r.lr.restartingTo(PARTY)), 20);
      const res = await r.lr.apply({ partyId: PARTY, gameDir: r.next("v2"), version: "v2" });
      clearInterval(watch);
      assert.equal(res.ok, kind === "healthy");
      assert.ok(seen.includes("v2"), `${kind}: named while it ran`);
      assert.equal(r.lr.restartingTo(PARTY), undefined, `${kind}: cleared after`);
    } finally {
      r.done();
    }
  }
});

test("healthy but a player never comes back: still ok (they catch up), counted as lagging, no rollback", async () => {
  const r = await rig(() => ({ kind: "healthy" }));
  try {
    r.host.players = 2;
    r.host.back = 2;
    await sleep(250); // the old build's status shows both players in
    r.host.back = 1; // after the restart only one comes back
    const res = await r.lr.apply({ partyId: PARTY, gameDir: r.next("v2"), version: "v2" });
    assert.equal(res.ok, true, res.error);
    assert.equal(res.lagging, 1);
    assert.deepEqual(r.lr.version(PARTY), { base: "v2", patches: [] });
  } finally {
    r.done();
  }
});

test("merge queue: a kept change whose restart listens then dies settles failed; never announced live, no rework offer to the loser", async () => {
  const dir = join(root, "mq");
  const r = await rig((v) => (v === "v2" ? { kind: "dies", aliveMs: 300 } : { kind: "healthy" }), { restartTimeoutMs: 1500, restartSettleMs: 600 });
  const live = tree(join(dir, "live"), GAME);
  const v0 = join(dir, "v0");
  cpSync(live, v0, { recursive: true });
  // The queue's live folder is the world's game: track it as v0.
  await r.lr.track(PARTY, { gameSlug: "g", dir: live, version: "v0" });
  await r.host.start({ partyId: PARTY, gameSlug: "g", version: "v0" });
  const settled: { how: string; why: string }[] = [];
  const offers: { owner: string; parked: Parked }[] = [];
  const notices: string[] = [];
  const results: ReloadResult[] = [];
  const director = new DirectorResolver({
    ask: async (owner) => (owner === "ben" ? "mine" : "theirs"),
    notice: (t) => notices.push(t),
    offerRework: (owner, parked) => offers.push({ owner, parked }),
    recommender: { recommend: async () => ({ pick: "change", why: "it fixes a report" }) },
    untilLive: true,
  });
  const resolver = {
    resolve: (c: Parameters<DirectorResolver["resolve"]>[0]) => director.resolve(c),
    settled: (id: string, how: "live" | "failed" | "withdrawn", why: string) => {
      settled.push({ how, why });
      director.settled(id, how, why);
    },
  };
  let seq = 0;
  const q = new MergeQueue({
    game: "g", liveDir: live, liveVersion: "v0", workDir: join(dir, "work"), gates: new FakeGates(1), director: resolver, patchSafe: () => true,
    live: {
      // The queue's versions are its own labels: the world's are v1, v2, ...
      apply: async (req) => {
        const res = await r.lr.apply({ partyId: PARTY, gameDir: req.gameDir, version: `v${++seq}`, who: req.who, task: req.task });
        results.push(res);
        return res;
      },
    },
  });
  try {
    // Ana's input change is live (a healthy restart); Ben's, on the same line from the same base, is kept by the
    // owners' answers, and its restart is a build that comes up and dies.
    const ana = await q.enqueue(change(v0, "v0", "ana-jump", "movement", { "project.godot": "config_version=5\n[input]\njump={}\n" }, { ownerId: "ana", title: "Jump key" }));
    assert.equal(ana.status, "merged");
    const ben = await q.enqueue(change(v0, "v0", "ben-dash", "enemies", { "project.godot": "config_version=5\n[input]\ndash={}\n" }, { ownerId: "ben", title: "Dash key" }));
    await q.idle();
    assert.equal(results.at(-1)?.path, "restart");
    assert.equal(results.at(-1)?.ok, false, "the restart that died is not ok");
    assert.equal(ben.status, "rejected");
    assert.deepEqual(settled.map((s) => s.how), ["failed"], "settled failed, never live");
    const d = director.decisions.at(-1)!;
    assert.ok(d.failed);
    assert.ok(!offers.some((o) => o.owner === "ana"), "the loser (Ana) is not offered a rework");
    assert.ok(!notices.some((t) => /kept "Dash key"/.test(t)), `no live announcement: ${notices.join("\n")}`);
    assert.equal(r.lr.version(PARTY)!.base, "v1", "the world stays on Ana's build");
    assert.match(readFileSync(join(live, "project.godot"), "utf8"), /jump/, "the queue's folder went back too");
  } finally {
    r.done();
  }
});
