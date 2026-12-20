/**
 * The party's agents in one gateway (T-15): every friend's buddy (T-12), the
 * Director (T-13), realize together with the Art Director's style frames and
 * the Producer (T-14, T-25), and the build to a play link.
 *
 * The room hands Board events here after each action returns; this class
 * routes them, turns realize events into the `session` message, and handles
 * the client messages that belong to agents (realize votes, plan approval
 * and rejection, lane claims during realize, the host's skip).
 */
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import type { BoardEvent } from "@buildparty/board";
import type { BoardState, CalloutRequest, ClientMessage, Session } from "@buildparty/protocol";
import { BuddyHub, ClaudeBuddyModel, FakeBuddyModel, type BuddyRecord, type MemoryStore } from "../../agents/buddy/src/index.ts";
import { ClaudeDirectorModel, Director, FakeDirectorModel, SpendMeter as DirectorMeter, type DirectorModel, type DirectorResult } from "../../agents/director/src/index.ts";
import {
  ClaudeArtDirectorModel,
  ClaudeProducerModel,
  claudeClient,
  cliHarnessRunner,
  FakeArtDirectorModel,
  FakeProducerModel,
  ideateFromGameDir,
  boardTaskId,
  RealizeSession,
  SpendMeter as ProducerMeter,
  type ArtDirectorModel,
  type HarnessRunner,
  type ProducerModel,
  type RealizeEvent,
  type StyleFrameProvider,
} from "../../agents/producer/src/index.ts";
import { partyScoped } from "../../budget/src/registry.ts";
import { AssetBudget, AssetRouter, AssetStyleFrames, KitbashStyleFrames } from "../../assets/src/index.ts";
import type { Catalog } from "../../assets/catalog/catalog.ts";
import { openLibrary, seedStartFrom } from "./library.ts";
import { SafetyStore } from "../../safety/src/store.ts";
import { ClaudeConsentClassifier, type ConsentClassifier } from "../../agents/buddy/src/index.ts";
import {
  ClaudeSprintModel,
  FileFeedbackStore,
  LocalPreview,
  Playtest,
  sprintPlan,
  tagFor,
  versionFolder,
  type PreviewDeployer,
  type Proposal,
  type SprintModel,
} from "../../agents/feedback/src/index.ts";
import { SpendMeter as BuddyMeter } from "../../agents/buddy/src/model.ts";
import { CalloutRouter, ClaudeCalloutModel, FakeCalloutModel, FileShotStore, type CalloutJob, type CalloutModel } from "../../agents/callout/src/index.ts";
import { gateOf } from "../../agents/producer/src/adapter.ts";
import { ClaudeModel } from "../../flow/src/model.ts";
import { godotEngine } from "../../engines/godot/adapter.ts";
import type { FlowModel } from "../../flow/src/model.ts";
import type { GameStore } from "../../gamestore/src/index.ts";
import { engineOf } from "../../gallery/src/recipe.ts";
import { remixBase } from "../../remix/src/index.ts";
import type { BuddyGateway, BuddyGatewayFactory, CalloutResult, PartyLink } from "./buddy.ts";
import { calloutDir } from "./callouts.ts";
import type { LiveEvent, LiveWorlds, MergedOutcome } from "./live.ts";
import { queuedRunner } from "./queue.ts";
import { partyConflicts, type PartyConflicts } from "./conflicts.ts";
import type { Config } from "./config.ts";
import type { Store } from "./db.ts";
import { admitted } from "../../budget/src/registry.ts";
import type { HarnessOutcome, TaskRecord } from "../../agents/producer/src/adapter.ts";
import { copyFrames } from "./workers.ts";
import { defaultRobloxPublisher, isRobloxGame, placeName, RobloxPlayBuilder, robloxPublishStatus, type RobloxPublisher } from "./robloxbuild.ts";
import { PAUSED_CODE, PAUSED_TEXT, pausedRunner, realHarnessRunner, workersMode, type WorkersSetting } from "./workers.ts";

/** T-38: the kit a Roblox game's plan.json names (a remix keeps it). */
function keptKit(gameDir: string): { kit?: string } {
  try {
    return kitOfPlan(JSON.parse(readFileSync(join(gameDir, ".buildparty/plan.json"), "utf8")));
  } catch {
    return {};
  }
}

function kitOfPlan(plan: unknown): { kit?: string } {
  const slug = (plan as { kit?: { slug?: unknown } } | undefined)?.kit?.slug;
  return typeof slug === "string" && /^[a-z][a-z0-9-]*$/.test(slug) ? { kit: slug } : {};
}

/**
 * T-38: what a remix keeps from its original: Roblox and the kit, read from
 * the original's remixed (published) version. Not from the remix's own folder:
 * the Director writes the remix's GameSoul.md and plan.json when the group
 * picks the base card, before realize starts (found by the M5 e2e, T-46).
 */
export function remixKeep(games: GameStore | undefined, slug: string): { engine: "roblox"; kit?: string } | undefined {
  try {
    const from = games?.meta(slug).remixOf;
    if (!games || !from) return undefined;
    const text = (f: string) => {
      try {
        return games.read(from.gameId, f, from.version).toString("utf8");
      } catch {
        return undefined;
      }
    };
    let plan: unknown;
    try {
      plan = JSON.parse(text(".buildparty/plan.json") ?? "null");
    } catch {
      plan = undefined;
    }
    return engineOf(text(".buildparty/GameSoul.md"), (plan ?? undefined) as { engine?: unknown } | undefined) === "roblox" ? { engine: "roblox", ...kitOfPlan(plan) } : undefined;
  } catch {
    return undefined;
  }
}

/** Repo root (for the stand-in kit and the harness CLI). */
export const REPO_ROOT = resolve(import.meta.dirname, "../../..");

/** Share of the party budget for the Director's Opus calls [guess], never under the T-13 default of $1. */
export const DIRECTOR_SHARE = 0.1;
/** Share of the party budget for the Art Director and Producer [guess], floor $1 (T-14's cap). */
export const PRODUCER_SHARE = 0.1;
/** Share of the party budget for style-frame images [guess], floor $0 (placeholders cost nothing). */
export const ASSET_SHARE = 0.05;
/** Share of the party budget for the Director's next-sprint plans (Opus) [guess], floor $0.50. */
export const FEEDBACK_SHARE = 0.05;
/** Share of the party budget for call-out drafts (Sonnet with the screenshot) [guess], floor $0.50. */
export const CALLOUT_SHARE = 0.05;
/** Cap for the playtest's "OK to share?" consent reader (Haiku) per party [guess]. */
export const PLAYTEST_CONSENT_USD = 0.1;

/** Buddy memory in the party server's SQLite (buddies survive a restart). */
export class SqliteMemoryStore implements MemoryStore {
  constructor(
    private store: Store,
    private partyId: string,
  ) {}
  async load(memberId: string): Promise<BuddyRecord | undefined> {
    return this.store.loadBuddy(this.partyId, memberId) as BuddyRecord | undefined;
  }
  async save(record: BuddyRecord): Promise<void> {
    this.store.saveBuddy(this.partyId, record.memberId, record);
  }
}

/** What the build step needs: the game, its plan's tasks done by the harness, a page to play. */
export interface PlayBuilder {
  /**
   * Gets the game folder ready for the harness (copies a kit when the folder
   * has no project yet). Runs before `RealizeSession.build()`. `kit` is the
   * realize answer (a kit slug such as "mp-platformer").
   */
  prepare(gameDir: string, opts?: { kit?: string }): Promise<void>;
  /** Writes the playable page into `<playDir>/<slug>/` after the harness ran; returns its path under /play. */
  publish(input: { gameDir: string; slug: string; board: BoardState; playDir: string; firstPlayable?: boolean }): Promise<{ path: string; ok: boolean; detail?: string }>;
}

/**
 * The $0 dry build (CI and servers without Godot): the smoke game stands in
 * for the kit, the T-05 harness runs every task in `--fake` mode, and the
 * play page says plainly that it is a dry run, with each task's gates. A real
 * build (kit, gates, Web export) is the studio's path (server/e2e) and a
 * follow-up for parties.
 */
export class DryPlayBuilder implements PlayBuilder {
  constructor(private kitDir = join(REPO_ROOT, "games/smoke")) {}

  async prepare(gameDir: string, opts: { kit?: string } = {}): Promise<void> {
    // T-26: a party's multiplayer kit (T-19, with Net, Persist and Reload) is the game's start,
    // so "Join world" runs the party's own game and its changes go live. Else the stand-in.
    // T-34: the engine adapter copies it (test-only addons stay with the kit).
    const r = await godotEngine().newGame(opts.kit, gameDir, { standIn: this.kitDir });
    if (!r.ok) throw new Error(r.detail);
  }

  async publish({ slug, board, playDir, firstPlayable }: { gameDir: string; slug: string; board: BoardState; playDir: string; firstPlayable?: boolean }) {
    const dir = join(playDir, slug);
    mkdirSync(dir, { recursive: true });
    const tasks = board.tasks.filter((t) => t.status !== "failed" || t.gate);
    const done = tasks.filter((t) => t.status === "done").length;
    const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
    const card = board.cards.find((c) => c.kind === "merged" || c.kind === "pitch");
    const rows = tasks
      .map((t) => `<li><strong>${esc(t.title)}</strong> · ${esc(t.status)}${t.gate ? ` · build ${t.gate.build}, playtest ${t.gate.playtest}, reviewer ${t.gate.reviewer}` : ""}</li>`)
      .join("\n");
    writeFileSync(
      join(dir, "index.html"),
      `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(slug)} (dry build)</title>
<style>body{font:16px system-ui,sans-serif;max-width:40rem;margin:2rem auto;padding:0 1rem;background:#101418;color:#e8eef2}h1{font-size:1.4rem}li{margin:.4rem 0}.dry{color:#f5c26b}</style>
</head><body>
<h1 id="game">${esc(slug)}</h1>
${card ? `<p>${esc(card.oneLine)}</p>` : ""}
<p class="dry">Dry build: the studio harness ran every task with fake workers and checks ($0). A real build exports the game here.</p>
<p>${done} of ${tasks.length} tasks done.</p>
<ul>${rows}</ul>
</body></html>
`,
    );
    // T-94: a first playable version is good once its first tasks are done and none failed; the rest is still building.
    const ok = firstPlayable ? done > 0 && !tasks.some((t) => t.status === "failed") : tasks.length > 0 && done === tasks.length;
    return { path: `/play/${slug}/`, ok, detail: `${done} of ${tasks.length} tasks done${firstPlayable ? ", the rest still building" : ""} (dry run)` };
  }
}

export interface AgentDeps {
  config: Config;
  store: Store;
  /** UI-8: the asset library (style frames and "Start from this"); default the server's mirrored catalog. */
  library?: (log?: (line: string) => void) => Promise<Catalog | undefined>;
  /** The harness; default: `harness run --fake` (the dry run). */
  harness?: HarnessRunner;
  builder?: PlayBuilder;
  /** T-38: the builder for Roblox games (default RobloxPlayBuilder: the kit through the Roblox adapter, a .rbxl download page). */
  robloxBuilder?: PlayBuilder;
  /** T-38: "Publish to Roblox" (default T-37's publishPlace; off without the Open Cloud keys). */
  robloxPublisher?: RobloxPublisher;
  /** Where a frozen playtest version is served; default: a copy under the party server's /play/ (T-16). */
  preview?: PreviewDeployer;
  /**
   * T-28: the game store. Each party game becomes a store game (its folder is
   * the store workspace) and every passing harness run is committed to it.
   * Without it games stay plain folders (tests that do not need history).
   */
  gameStore?: GameStore;
  /** Absolute base for image URLs on the Board (Card.imageUrl must be absolute). Default: config.publicUrl or http://localhost:<port>. */
  publicUrl?: string;
  /**
   * T-20b hot reload: every harness run that merged a change puts it into
   * the party's running world; the World status line follows each reload,
   * and call-outs say "Fixed" once the version with their fix is live.
   */
  live?: LiveWorlds;
  /**
   * T-26: with `live`, harness runs go through the game's merge queue (on by
   * default). `false` keeps T-20b's direct path: the run merges into the
   * folder and LiveWorlds.merged() puts it live.
   */
  mergeQueue?: boolean;
  /** Godot for the merge queue's parse check (default GODOT or BP_GODOT). */
  godot?: string;
  /**
   * T-47: which workers build (default: workersMode(process.env), BP_WORKERS).
   * Ignored when `harness` is given (tests and e2e lane agents).
   */
  workers?: WorkersSetting;
  /** T-47: the real runner's work and failure-memory roots (defaults: BP_WORK_ROOT or /tmp, and <data>/attempts). */
  realWorkers?: { workRoot?: string; attemptsRoot?: string; exec?: Parameters<typeof realHarnessRunner>[0]["exec"] };
  /** T-51b: lane disagreements: host timeout (default BP_CONFLICT_TIMEOUT_MS, else 3 min) and the quick vote's length. */
  conflicts?: { timeoutMs?: number; voteMs?: number };
  log?: (line: string) => void;
}

interface Models {
  director?: DirectorModel;
  art?: ArtDirectorModel;
  producer?: ProducerModel;
  flow?: FlowModel;
  sprint?: SprintModel;
  consent?: ConsentClassifier;
  callout?: CalloutModel;
}

/** T-32c: model calls made outside any cost scope (the T-16 sprint plan, playtest consent, ...) charge this party. */
function scopedModels(m: Models, partyId: string): Models {
  return {
    director: partyScoped(m.director, partyId, "director"),
    art: partyScoped(m.art, partyId, "art-director"),
    producer: partyScoped(m.producer, partyId, "producer"),
    flow: partyScoped(m.flow, partyId, "buddy"),
    sprint: partyScoped(m.sprint, partyId, "director"),
    consent: partyScoped(m.consent, partyId, "buddy"),
    callout: partyScoped(m.callout, partyId, "callout"),
  };
}

export function modelsFor(mode: Config["models"], budgetUsd: number): Models {
  if (mode === "none") return {};
  if (mode === "fake") {
    return {
      director: new FakeDirectorModel(),
      art: new FakeArtDirectorModel(null),
      producer: new FakeProducerModel([null]),
      // No draft: the router's built-in wording ($0, deterministic).
      callout: new FakeCalloutModel(),
    };
  }
  const client = claudeClient();
  const pm = new ProducerMeter(Math.max(1, budgetUsd * PRODUCER_SHARE));
  return {
    director: new ClaudeDirectorModel(new DirectorMeter(Math.max(1, budgetUsd * DIRECTOR_SHARE))),
    art: new ClaudeArtDirectorModel(pm, client),
    producer: new ClaudeProducerModel(pm, client),
    flow: new ClaudeModel(),
    sprint: new ClaudeSprintModel(new ProducerMeter(Math.max(0.5, budgetUsd * FEEDBACK_SHARE)), client),
    consent: new ClaudeConsentClassifier(new BuddyMeter(PLAYTEST_CONSENT_USD)),
    callout: new ClaudeCalloutModel(new ProducerMeter(Math.max(0.5, budgetUsd * CALLOUT_SHARE)), client),
  };
}

type Approval = { memberId: string; approve: boolean; reason?: string };

export class PartyAgents implements BuddyGateway {
  readonly hub: BuddyHub;
  director!: Director;
  realize?: RealizeSession;
  private link!: PartyLink;
  private models!: Models;
  private ticker?: NodeJS.Timeout;
  /** Bumped for every new game in the party; late events from an older round are dropped. */
  private round = 0;
  private answers: NonNullable<Session["answers"]> = [];
  private styleOptions?: { id: string; label: string }[];
  private style?: string;
  private plan?: { revision: number; approvals: Map<string, Approval> };
  private build?: NonNullable<Session["build"]>;
  /** T-21: call-out runs editing the game right now; a build or rollback waits for them (one writer per game folder). */
  private calloutRuns = new Set<Promise<unknown>>();
  private realizeFailed?: string;
  /** T-16: the playtest loop of the current game (made after its first build). */
  playtest?: Playtest;
  private sprint?: { version: number; revision: number; proposal: Proposal };
  /** T-21: call-outs from the live world. */
  callouts!: CalloutRouter;
  /** T-51b: lane disagreements (the merge queue's Director, the Board's conflict cards). */
  readonly conflicts: PartyConflicts;
  private closed = false;
  private offLive?: () => void;
  private readonly harness: HarnessRunner;
  /** T-47: which workers this party's builds use ("custom": a runner the caller passed in). */
  readonly workers: WorkersSetting | { mode: "custom"; paused: false; reason: string };
  private pausedSaid = false;
  private readonly builder: PlayBuilder;
  private readonly robloxBuilder: PlayBuilder;
  private readonly safety: SafetyStore;

  constructor(
    readonly partyId: string,
    private deps: AgentDeps,
  ) {
    const { config } = deps;
    // T-47: real Claude workers, the paused stand-in (no key in production), or T-15's dry stand-ins.
    const setting = deps.workers ?? workersMode(process.env);
    this.workers = deps.harness ? { mode: "custom", paused: false, reason: "a runner passed in by the caller" } : setting;
    const inner = deps.harness ?? this.defaultRunner(setting);
    this.log(`workers: ${this.workers.mode}${this.workers.paused ? " (paused)" : ""}: ${this.workers.reason}`);
    this.conflicts = partyConflicts({
      partyId, models: config.models, board: () => this.link?.board(), say: (m, t) => this.hub.say(m, t),
      notice: (m, level, text, code) => this.link?.notice?.(m, level, text, code), changed: () => this.changed(),
      ...(deps.live ? { queues: deps.live.queues } : {}), callout: (m, req) => this.callouts.submit(m, req),
      dir: join(config.gamesDir, "..", "conflicts", partyId), ...deps.conflicts, log: (l) => this.log(l),
    });
    // T-26: with hot reload, every run goes through the game's merge queue (T-23), which puts it live.
    const live = deps.live && deps.mergeQueue !== false ? this.withQueue(inner, deps.live) : this.withLive(inner);
    // T-38: a Roblox game has no live world, so its runs merge straight into the folder (no queue, no reload).
    const run: HarnessRunner = (call) => (isRobloxGame(call.gameDir) ? inner(call) : live(call));
    this.harness = storeCommits(run, deps.gameStore, (l) => this.log(l));
    this.builder = deps.builder ?? new DryPlayBuilder();
    this.robloxBuilder = deps.robloxBuilder ?? new RobloxPlayBuilder({ log: (l) => this.log(l) });
    // T-31: buddies and images follow the party's content level (set by the host at /safety/levels/party/:id).
    this.safety = new SafetyStore(deps.store.sqlite as unknown as ConstructorParameters<typeof SafetyStore>[0]);
    const contentLevel = () => this.safety.partyLevel(partyId);
    this.hub = new BuddyHub({
      store: new SqliteMemoryStore(deps.store, partyId),
      modelFor:
        config.models === "none" ? undefined : (_id, meter) => (config.models === "fake" ? new FakeBuddyModel(meter) : new ClaudeBuddyModel(meter, undefined, { contentLevel })),
    });
  }

  /** T-47: the runner for a workers setting (no runner passed in). */
  private defaultRunner(setting: WorkersSetting): HarnessRunner {
    const log = (l: string) => this.log(l);
    if (setting.mode === "real" && setting.paused) return pausedRunner(log);
    if (setting.mode === "real") {
      const { config } = this.deps;
      const rw = this.deps.realWorkers ?? {};
      return realHarnessRunner({
        partyId: this.partyId,
        attemptsRoot: rw.attemptsRoot ?? join(config.gamesDir, "..", "attempts"),
        ...(rw.workRoot ? { workRoot: rw.workRoot } : {}),
        ...(rw.exec ? { exec: rw.exec } : {}),
        log,
      });
    }
    // Dry: T-15's stand-ins, labelled dry in the log and on every task's evidence.
    const dry = cliHarnessRunner({ fake: true });
    return async (call) => {
      log(`[workers] dry ${call.taskId} (${call.laneId}): stand-in workers, $0`);
      const r = await dry(call);
      return Object.assign(r, { workers: "dry" as const, record: { evidence: { mode: "dry" as const, frames: [] } } });
    };
  }

  /** T-47 item 6: a finished run's Board record; real demo frames are copied under /play/<slug>/evidence/<task>/. */
  private boardRecord(taskId: string, r: HarnessOutcome): TaskRecord | undefined {
    const rec = r.record;
    if (!rec?.evidence) return rec;
    const slug = this.link?.board().party.gameSlug;
    if (!rec.evidence.frames.length || !slug) return rec;
    try {
      const rel = join(slug, "evidence", taskId);
      const names = copyFrames(rec.evidence.frames, join(this.deps.config.playDir, rel));
      return { ...rec, evidence: { ...rec.evidence, frames: names.map((n) => `/play/${rel.split("/").map(encodeURIComponent).join("/")}/${encodeURIComponent(n)}`) } };
    } catch (e) {
      this.log(`evidence frames for ${taskId} not copied: ${(e as Error).message}`);
      return { ...rec, evidence: { ...rec.evidence, frames: [] } };
    }
  }

  /** T-47 item 5: the host hears once per party that AI building is paused; every lane's line says so. */
  private sayPaused(): void {
    if (this.pausedSaid || !this.link) return;
    this.pausedSaid = true;
    const host = this.link.board().party.hostId;
    this.link.notice?.(host, "warn", PAUSED_TEXT, PAUSED_CODE);
    this.log("AI building is paused: no ANTHROPIC_API_KEY (the admin health page flags it)");
  }

  /**
   * T-20b: after a harness run that passed, the merged change goes into the
   * party's running world. A change that cannot go live (the world rolled
   * back; LiveWorlds put the folder back) fails the run, so its task goes back
   * to the queue; `live` says what happened.
   */
  private withLive(run: HarnessRunner): HarnessRunner {
    const live = this.deps.live;
    if (!live) return run;
    return async (call) => {
      const r = await run(call);
      if (r.status !== "passed" || (r as { merged?: boolean }).merged === false) return r;
      // The harness reports the files of the attempt it merged.
      const files = (r as { attempts?: { changedFiles?: string[] }[] }).attempts?.at(-1)?.changedFiles;
      const m = await live.merged(this.partyId, {
        gameDir: call.gameDir, task: call.task.slice(0, 280), taskId: call.taskId, who: this.laneWho(call.laneId),
        ...(Array.isArray(files) && files.length ? { files } : {}),
      });
      if (m.ok) return Object.assign(r, { live: m });
      const error = `the change passed its gates but could not go live in the world: ${m.error ?? "unknown error"}`;
      return Object.assign({ ...r, status: "failed" as const, error, failureReport: `${r.failureReport ? `${r.failureReport}\n` : ""}${error}` }, { live: m });
    };
  }

  /**
   * T-26: the run works on a copy of the live game and its change goes
   * through the game's merge queue, which rebases it on the other lanes'
   * merges, re-checks it, writes the folder and puts it live (T-20). Merged
   * files are claimed for the lane, so call-outs on them route there.
   */
  private withQueue(inner: HarnessRunner, live: LiveWorlds): HarnessRunner {
    const godot = this.deps.godot ?? process.env.GODOT ?? process.env.BP_GODOT;
    return queuedRunner({
      partyId: this.partyId,
      live,
      inner,
      director: this.conflicts.director,
      workDir: join(this.deps.config.gamesDir, "..", "queue", this.partyId),
      ...(godot ? { godot } : {}),
      kind: (call) => (this.callouts?.list().some((c) => c.taskId === call.taskId) ? "callout" : "feature"),
      owner: (laneId) => this.link?.board().lanes.find((l) => l.id === laneId)?.ownerId,
      who: (laneId) => this.laneWho(laneId),
      claims: () => this.link?.board().claims ?? [],
      status: (agent, text, pct) => {
        const r = this.link?.act("pushStatus", { agent: agent.slice(0, 64), text: text.slice(0, 280), ...(pct !== undefined ? { pct } : {}) });
        if (r && !r.ok) this.log(`queue status line refused: ${r.error.code}`);
      },
      claim: (laneId, taskId, path) => {
        const r = this.link?.act("claimPath", { laneId, taskId, path });
        if (r && !r.ok && r.error.code !== "path-conflict") this.log(`claim ${path} for ${laneId}: ${r.error.code}`);
      },
      onMerged: (taskIds) => void this.callouts?.worldUpdated(taskIds).catch((e) => this.log(`call-outs: ${e}`)),
      log: (l) => this.log(l),
    });
  }

  /** Who a lane's change is "asked by": its owner's name, else the lane's. */
  private laneWho(laneId: string): string | undefined {
    if (!this.link) return undefined;
    const st = this.link.board();
    const lane = st.lanes.find((l) => l.id === laneId);
    return st.members.find((m) => m.id === lane?.ownerId)?.name ?? lane?.name;
  }

  /** T-20b: a party event from the live world. */
  private onLive(e: LiveEvent): void {
    if (e.kind === "status") {
      const r = this.link.act("pushStatus", { agent: "World", text: e.text.slice(0, 280), pct: /^Updating/.test(e.text) ? 50 : 100 });
      if (!r.ok) this.log(`world status line refused: ${r.error.code}`);
    } else if (e.kind === "reload" && e.reload.event === "world.reloaded") {
      void this.callouts?.worldUpdated(e.reload.taskId ? [e.reload.taskId] : undefined).catch((err) => this.log(`call-outs: ${err}`));
    } else if (e.kind === "started") {
      // A world that starts runs everything merged so far.
      void this.callouts?.worldUpdated().catch((err) => this.log(`call-outs: ${err}`));
    }
  }

  private log(line: string): void {
    (this.deps.log ?? ((l: string) => console.log(l)))(`[party ${this.partyId}] ${line}`);
  }

  // ------------------------------------------------------------ BuddyGateway

  attach(link: PartyLink): void {
    this.link = link;
    this.hub.attach(link);
    this.models = scopedModels(modelsFor(this.deps.config.models, link.board().party.budgetUsd), this.partyId);
    const w = this.deps.config.waits;
    this.director = new Director({
      gamesRoot: this.deps.config.gamesDir,
      model: this.models.director,
      timeouts: { pitchMs: w.pitchMs, voteMs: w.voteMs, reviewMs: w.reviewMs },
      // Not awaited: the Director's queue moves on while realize starts.
      onDone: (r) => void this.startRealize(r).catch((e) => this.log(`realize: ${e}`)),
      log: (l) => this.log(l),
      // T-30: a party made by POST /games/:id/remix has its game from the start; the Director opens from the original.
      remix: () => {
        const slug = link.board().party.gameSlug;
        const games = this.deps.gameStore;
        if (!slug || !games) return undefined;
        try {
          return remixBase(games, slug);
        } catch (e) {
          this.log(`remix base: ${(e as Error).message}`);
          return undefined;
        }
      },
    });
    this.director.attach(link);
    const base = (this.deps.publicUrl ?? this.deps.config.publicUrl ?? `http://localhost:${this.deps.config.port}`).replace(/\/+$/, "");
    const dir = calloutDir(this.deps.config.gamesDir, this.partyId);
    this.callouts = new CalloutRouter({
      board: () => link.board(),
      act: (action, input) => link.act(action, input),
      say: (memberId, text) => this.hub.say(memberId, text),
      model: this.models.callout,
      consent: this.models.consent,
      shots: new FileShotStore(join(dir, "shots"), `${base}/callout-shots/${encodeURIComponent(this.partyId)}`),
      run: (job) => this.runCallout(job),
      // T-20b: with hot reload wired, "Fixed, take a look!" waits for the version that holds the fix.
      waitForWorld: this.deps.live !== undefined,
      // T-26: the merge queue is the game folder's one writer, so lanes' call-outs run side by side.
      parallelLanes: this.deps.live !== undefined && this.deps.mergeQueue !== false,
      // T-94: once a first playable version is out, call-outs and requests go ahead while the rest of the plan builds.
      ready: () => !!link.board().party.gameSlug && (this.build?.status === "done" || (this.build?.status !== "running" && this.realize?.stage !== "building")),
      pitch: () => this.realize?.soul?.pitch,
      file: join(dir, "callouts.json"),
      onChange: () => this.changed(),
      log: (l) => this.log(l),
    });
    this.offLive = this.deps.live?.onEvent((partyId, e) => {
      if (partyId === this.partyId && !this.closed) this.onLive(e);
    });
    // A party restored mid-ideate picks up from the Board.
    if (link.board().party.phase === "ideate") {
      void this.director.onBoardEvents([{ type: "phase-started", phase: "ideate", previous: "lobby" }]).catch((e) => this.log(`director restart failed: ${e}`));
    }
    // T-51c: lane disagreements open when the party stopped reopen with the time they had left.
    this.conflicts.resume();
  }

  onMemberJoined(memberId: string): Promise<void> {
    const p = this.hub.onMemberJoined(memberId);
    this.changed();
    return p;
  }

  onChat(memberId: string, text: string): Promise<void> {
    // While a playtest asks its questions, the friend's buddy reads the answers.
    if (this.playtest?.wants(memberId)) {
      return this.playtest
        .hear(memberId, text)
        .catch((e) => this.log(`playtest hear: ${e}`))
        .finally(() => this.changed());
    }
    // T-51b: an owner's (or the leader's) answer to their buddy's conflict question.
    if (this.conflicts.wants(memberId) && this.conflicts.hear(memberId, text)) return Promise.resolve();
    // T-21: the caller's answer to "Make the slime slower?".
    if (this.callouts?.wants(memberId)) {
      // A line that finds nothing waiting by its turn (a second quick line) still reaches the buddy.
      return this.callouts.hear(memberId, text).then(
        (heard) =>
          heard || !this.link.board().members.some((m) => m.id === memberId)
            ? undefined
            : this.hub.onChat(memberId, text).catch((e) => this.log(`buddy chat: ${e}`)),
        (e) => this.log(`call-out hear: ${e}`),
      );
    }
    // T-26: in the live world, "make jumps higher" said to the buddy is a change request: it goes
    // the call-out way (the buddy asks back, then a lane's agent, the merge queue and the world).
    const ask = this.liveRequest(text);
    if (ask) {
      return this.callouts.submit(memberId, { text: ask, chips: [], label: "game" }).then(
        (r) => (r.ok ? undefined : this.hub.say(memberId, r.note)),
        (e) => this.log(`change request: ${e}`),
      );
    }
    return this.hub.onChat(memberId, text);
  }

  /**
   * A change request said to the buddy while the party's game is built and
   * its world can take live changes [guess: a verb-first check, no model;
   * a Haiku router can replace it]. Questions and small talk stay with the buddy.
   */
  private liveRequest(text: string): string | undefined {
    if (!this.deps.live || this.build?.status !== "done" || !this.link.board().party.planApproved) return undefined;
    return changeRequest(text);
  }

  /** T-21: a call-out from a member's call-out sheet. */
  async onCallout(memberId: string, req: CalloutRequest): Promise<CalloutResult> {
    return this.callouts.submit(memberId, req);
  }

  /**
   * T-21: the lane's agent fixes one call-out: the same harness as the plan's
   * tasks, on the party's game. T-20 (live reload) then calls
   * \`callouts.worldUpdated()\`; until it does, a done task counts as fixed.
   */
  private async runCallout(job: CalloutJob): Promise<{ ok: boolean; gate?: import("@buildparty/protocol").Gate; detail?: string }> {
    const slug = this.link.board().party.gameSlug;
    if (!slug) return { ok: false, detail: "there is no game yet" };
    const out = join(this.deps.config.gamesDir, "..", "builds", slug, job.taskId);
    mkdirSync(out, { recursive: true });
    // The router checked ready() in this same tick, so no build is running, or (T-94) only the rest of the
    // plan after a first playable version, which goes through the merge queue like this run; a build that
    // starts later waits for these runs (calloutRuns) before it touches the game folder.
    // T-47: real call-out fixes go through the party's usage guard like plan tasks (at 100% they wait, never fail).
    const harness = this.workers.mode === "real" && !this.workers.paused ? admitted(this.harness, this.partyId) : this.harness;
    const run = harness({ gameDir: join(this.deps.config.gamesDir, slug), task: job.task, acceptance: job.acceptance, out, taskId: job.taskId, laneId: job.laneId });
    this.calloutRuns.add(run);
    let r: Awaited<typeof run>;
    try {
      r = await run;
    } finally {
      this.calloutRuns.delete(run);
    }
    if (r.paused) {
      this.sayPaused();
      return { ok: false, detail: PAUSED_TEXT };
    }
    const live = (r as { live?: MergedOutcome }).live;
    // Nothing a player runs changed: there is no new version to wait for.
    if (r.status === "passed" && live?.none) await this.callouts.worldUpdated([job.taskId]);
    return {
      ok: r.status === "passed",
      gate: gateOf(r),
      detail: r.failureReport ?? r.error,
      ...(live && !live.ok ? { liveFailed: live.error ?? "the world rolled back" } : {}),
    };
  }

  say(memberId: string, text: string): Promise<void> {
    return this.hub.say(memberId, text);
  }

  async close(): Promise<void> {
    this.closed = true;
    this.offLive?.();
    if (this.ticker) clearInterval(this.ticker);
    this.director?.close();
    this.conflicts.close();
    await this.hub.close();
  }

  async onBoardEvents(events: BoardEvent[]): Promise<void> {
    // Buddies talk at their own pace (model calls): never hold the Director up.
    void this.hub.onBoardEvents(events).catch((e) => this.log(`buddies: ${e}`));
    void this.callouts?.onBoardEvents(events).catch((e) => this.log(`call-outs: ${e}`));
    // A new ideate (a second game in the same party) starts a fresh round.
    if (events.some((e) => e.type === "phase-started" && e.phase === "ideate")) this.resetRound();
    await this.director.onBoardEvents(events);
    for (const e of events) {
      if (e.type === "member-left") this.conflicts.memberLeft(e.memberId);
      if (e.type === "member-left" && this.realize) await this.realize.onMemberLeft(e.memberId, e.lanesToDirector);
    }
    if (events.some((e) => e.type !== "status")) this.changed();
  }

  routes(msg: ClientMessage): boolean {
    switch (msg.type) {
      case "skip-wait":
      case "realize-vote":
      case "reject-plan":
      case "playtest-start":
      case "playtest-end":
      case "rollback":
      case "conflict-pick":
      case "conflict-undo":
      case "publish-roblox":
        return true;
      case "vote-reveal":
        // UI-3: the hidden style question (a Board vote session is revealed by the room first).
        return !!this.realize?.current();
      case "playtest":
        // Without a built game the room keeps the protocol 1/2 behaviour (a logged Board note).
        return !!this.playtest;
      case "approve-plan":
      case "lock-plan":
        return this.realize?.stage === "approval" || this.realize?.stage === "revising";
      case "claim-lane":
        return !!this.realize;
      default:
        return false;
    }
  }

  async onClientMessage(memberId: string, msg: ClientMessage): Promise<void> {
    const tell = (level: "info" | "warn", text: string, code: string) => this.link.notice?.(memberId, level, text, code);
    switch (msg.type) {
      case "skip-wait": {
        const ok = await this.director.skip(memberId);
        if (!ok) tell("warn", "Nothing to skip right now (only the host, or the leader, can end a wait).", "not-allowed");
        break;
      }
      case "realize-vote": {
        if (!this.realize) return tell("warn", "There is no question open right now.", "not-allowed");
        const r = msg.lock ? await this.realize.lock(memberId, msg.answer) : await this.realize.vote(memberId, msg.answer);
        if (!r.ok) tell("warn", r.note ?? "That vote did not count.", "not-allowed");
        break;
      }
      case "reject-plan": {
        if (!this.realize) return tell("warn", "There is no plan waiting for approval.", "not-allowed");
        const r = await this.realize.reject(memberId, msg.reason);
        if (!r.ok) tell("warn", r.note ?? "That did not count.", "not-allowed");
        else if (r.note) tell("info", r.note, "noted");
        break;
      }
      case "approve-plan": {
        if (!this.realize) return tell("warn", "There is no plan waiting for approval.", "not-allowed");
        const r = await this.realize.approve(memberId);
        if (!r.ok) tell("warn", r.note ?? "That did not count.", "not-allowed");
        break;
      }
      case "lock-plan": {
        // UI-4: the ready-check's Lock it in (the Board's lockPlan holds the rule per mode).
        if (!this.realize) return tell("warn", "There is no plan waiting to lock in.", "not-allowed");
        const r = await this.realize.lockPlan(memberId);
        if (!r.ok) tell("warn", r.note ?? "That did not count.", r.code ?? "not-allowed");
        break;
      }
      case "claim-lane": {
        if (!this.realize) return tell("warn", "There are no lanes to claim yet.", "not-allowed");
        const r = msg.release ? this.realize.release(memberId, msg.laneId) : this.realize.claim(memberId, msg.laneId);
        // A taken lane is explained by the buddy (RealizeSession.claim); other refusals come back as a notice.
        if (!r.ok && r.error.code !== "lane-taken") tell("warn", r.error.message, r.error.code);
        break;
      }
      case "playtest-start": {
        if (!this.playtest) return tell("warn", "Build the game first, then playtest it.", "not-allowed");
        if (this.build?.status === "running" || this.realize?.stage === "approval" || this.realize?.stage === "revising") {
          return tell("warn", "Finish the current plan and build first.", "not-allowed");
        }
        const r = await this.playtest.start(memberId, msg.minutes);
        if (!r.ok) tell("warn", r.note ?? "The playtest did not start.", "not-allowed");
        break;
      }
      case "publish-roblox":
        return this.publishRoblox(memberId, tell);
      case "playtest-end": {
        if (!this.playtest) return tell("warn", "No playtest is running.", "not-allowed");
        const r = await this.playtest.end(memberId);
        if (!r.ok) tell("warn", r.note ?? "That did not work.", "not-allowed");
        break;
      }
      case "playtest": {
        if (!this.playtest) return tell("warn", "There is no playtest right now.", "not-allowed");
        const r = await this.playtest.submit(memberId, msg.fun, msg.note, msg.tags, msg.more);
        if (!r.ok) tell("warn", r.note ?? "That did not count.", "not-allowed");
        break;
      }
      case "rollback": {
        if (!this.playtest) return tell("warn", "There are no versions yet.", "not-allowed");
        const stage = this.realize?.stage;
        if (this.build?.status === "running" || this.calloutRuns.size || stage === "approved" || stage === "building" || stage === "revising") {
          return tell("warn", "Wait for the build to finish before rolling back.", "not-allowed");
        }
        if (memberId !== this.link.board().party.hostId) return tell("warn", "Only the host can roll the game back.", "not-allowed");
        const r = this.playtest.rollback(memberId, msg.version);
        if (!r.ok || !r.version) return tell("warn", r.note ?? "The rollback did not work.", "not-allowed");
        // A next sprint written from the newer version's notes no longer applies.
        if (stage === "approval" && this.realize?.cancelSprint()) {
          this.sprint = undefined;
          for (const m of this.link.board().members) void this.hub.say(m.id, "The next sprint that was waiting for approval was dropped, because it was planned on the version we rolled back from.");
        }
        this.build = { status: "done", playUrl: r.version.playUrl, detail: `rolled back to version ${r.version.n}` };
        break;
      }
      case "conflict-pick": {
        const r = this.conflicts.pick(memberId, msg.cardId, msg.pick);
        if (!r.ok) tell("warn", r.note ?? "That pick did not count.", "not-allowed");
        break;
      }
      case "vote-reveal": {
        if (!this.realize) return tell("warn", "There is no vote open right now.", "not-allowed");
        const r = await this.realize.reveal(memberId);
        if (!r.ok) tell("warn", r.note ?? "That did not work.", "not-allowed");
        break;
      }
      case "conflict-undo": {
        const r = await this.conflicts.undo(memberId, msg.decisionId);
        if (!r.ok) tell("warn", r.note ?? "That did not undo.", "not-allowed");
        break;
      }
      default:
        return;
    }
    this.changed();
  }

  session(): Session {
    const st = this.link.board();
    const s: Session = { stage: this.stage(st) };
    // T-38: the target badge (a Godot game sends nothing, as before).
    if (this.realize?.soul?.engine === "roblox") s.engine = "roblox";
    if (this.director) {
      const stage = this.director.stage;
      s.director = { stage, canSkip: ["collect", "review", "vibes", "vote", "failed"].includes(stage) };
    }
    const open = this.realize?.current();
    if (open) {
      const votes: Record<string, string> = {};
      for (const [m, b] of open.votes) votes[m] = (b.key.startsWith("text:") ? b.label : b.key).slice(0, 200);
      s.question = {
        step: open.question.step,
        text: open.question.text.slice(0, 4000),
        options: open.options.slice(0, 12).map((o) => ({ id: o.id.slice(0, 64), label: o.label.slice(0, 280) })),
        recommended: open.question.recommended.slice(0, 64),
        deadline: Math.max(0, Math.round(open.deadline)),
        votes,
        // UI-3: the style vote is hidden until it settles (the room shows each member only their own vote).
        ...(open.question.step === "artStyle" ? { hidden: true, voted: Object.keys(votes) } : {}),
      };
    }
    if (this.styleOptions) s.styleOptions = this.styleOptions.slice(0, 6);
    if (this.style) s.style = this.style.slice(0, 280);
    if (this.answers.length) s.answers = this.answers.slice(-12);
    if (this.plan) {
      const all = [...this.plan.approvals.values()];
      s.plan = {
        revision: this.plan.revision,
        approvals: all.filter((a) => a.approve).map((a) => a.memberId),
        rejections: all.filter((a) => !a.approve).map((a) => ({ memberId: a.memberId, reason: (a.reason ?? "").slice(0, 4000) })),
        rule: st.party.mode === "everyone" ? "majority" : st.party.mode === "leader" ? "leader" : "host",
      };
    }
    if (this.build) s.build = this.build;
    const callouts = this.callouts?.list() ?? [];
    if (callouts.length) s.callouts = callouts;
    const conflicts = this.conflicts.session();
    if (conflicts.length) s.conflicts = conflicts;
    const pt = this.playtest?.view();
    if (pt) s.playtest = pt;
    const versions = this.playtest?.versions();
    if (versions?.length) s.versions = versions;
    if (this.sprint) {
      const { proposal, revision, version } = this.sprint;
      const notes = this.playtest?.notes() ?? [];
      s.sprint = {
        version,
        clusters: proposal.clusters.slice(0, 12).map((c) => ({ theme: c.theme.slice(0, 200), noteIds: c.noteIds })),
        tasks: proposal.tasks.slice(0, 6).map((t) => ({ taskId: boardTaskId(revision, t.id), title: t.title.slice(0, 200), laneId: t.laneId, noteIds: t.noteIds })),
        notes: notes.slice(0, 30).map((n) => ({ id: n.id, memberId: n.memberId, text: n.text.slice(0, 500), ...(n.fun ? { fun: n.fun } : {}) })),
      };
    }
    return s;
  }

  private stage(st: BoardState): Session["stage"] {
    if (this.realizeFailed) return "failed";
    // A next-sprint plan waits for approval while the last build's play link stays up.
    if (this.realize && ["approval", "revising", "approved"].includes(this.realize.stage) && this.build?.status !== "running") return this.realize.stage as Session["stage"];
    if (this.build) return this.build.status === "done" ? "built" : this.build.status === "failed" ? "failed" : "building";
    if (this.realize) return this.realize.stage === "idle" ? "questions" : this.realize.stage;
    return st.party.phase === "ideate" ? "ideate" : "idle";
  }

  /** Sends the session to everyone (cheap: a small JSON message). */
  changed(): void {
    if (!this.closed) this.link?.sessionChanged?.();
  }

  // ------------------------------------------------------------ realize

  /**
   * T-38: the host publishes the built .rbxl to their Roblox place (T-37's
   * Open Cloud publish). Refused while the keys are missing, during a build,
   * or while a publish runs; the result lands on the session and in chat.
   */
  private async publishRoblox(memberId: string, tell: (level: "info" | "warn", text: string, code: string) => void): Promise<void> {
    const st = this.link.board();
    const b = this.build;
    if (memberId !== st.party.hostId) return tell("warn", "Only the host can publish to Roblox.", "not-allowed");
    if (!b || b.engine !== "roblox" || !b.download || !st.party.gameSlug) return tell("warn", "There is no built Roblox game to publish yet.", "not-allowed");
    if (b.status === "running" || b.status === "queued") return tell("warn", "Wait for the build to finish before publishing.", "not-allowed");
    if (b.publish?.busy) return tell("warn", "A publish is already running.", "not-allowed");
    const status = robloxPublishStatus();
    if (!status.on) {
      b.publish = { ...b.publish, ...status };
      this.changed();
      return tell("warn", status.reason, "not-allowed");
    }
    const slug = st.party.gameSlug;
    const file = join(this.deps.config.playDir, slug, placeName(slug));
    b.publish = { ...status, busy: true };
    this.changed();
    let line: string;
    try {
      const r = await (this.deps.robloxPublisher ?? defaultRobloxPublisher)(file);
      if (r.status === "skipped" || r.status === "failed") {
        b.publish = { ...status, reason: `The last publish did not go through: ${r.reason}`.slice(0, 400) };
        line = `Publishing to Roblox didn't work: ${r.reason}`;
      } else {
        b.publish = { on: true, reason: `Published version ${r.version} to Roblox.`, url: r.url, version: r.version };
        line = `It's live on Roblox (version ${r.version}): ${r.url}`;
      }
    } catch (e) {
      b.publish = { ...status, reason: `The last publish did not go through: ${(e as Error).message}`.slice(0, 400) };
      line = `Publishing to Roblox didn't work: ${(e as Error).message}`;
    }
    this.log(`[roblox] publish ${slug}: ${b.publish.reason}`);
    if (this.build === b) {
      for (const m of this.link.board().members) this.link.say(m.id, line.slice(0, 500));
    }
    this.changed();
  }

  /** Drops the current game's realize session, build and answers (a new ideate, or a new winner). */
  private resetRound(): void {
    this.round++;
    if (this.ticker) clearInterval(this.ticker);
    this.ticker = undefined;
    this.realize = undefined;
    this.build = undefined;
    this.plan = undefined;
    this.answers = [];
    this.styleOptions = undefined;
    this.style = undefined;
    this.realizeFailed = undefined;
    this.playtest = undefined;
    this.sprint = undefined;
  }

  private async startRealize(result: DirectorResult): Promise<void> {
    if (this.closed) return;
    this.resetRound();
    const round = this.round;
    const { config } = this.deps;
    const st = this.link.board();
    const winner = st.cards.find((c) => c.id === result.winnerId);
    const slugSet = this.link.act("setGameSlug", { slug: result.slug });
    if (!slugSet.ok) this.log(`setGameSlug refused: ${slugSet.error.code}`);
    this.intoStore(result.slug, result.gameDir);
    const models = this.models;
    const base = (this.deps.publicUrl ?? config.publicUrl ?? `http://localhost:${config.port}`).replace(/\/+$/, "");
    // T-32a: a signed link: style frames are the party's until the game is shown in the gallery.
    const frameUrl = (file: string) => {
      const path = `/game-files/${encodeURIComponent(result.slug)}/${file.split("/").map(encodeURIComponent).join("/")}`;
      return `${base}${path}?sig=${this.deps.store.tickets.signForever(path)}`;
    };
    const generated: StyleFrameProvider = new AssetStyleFrames({
      router: new AssetRouter({
        gameDir: result.gameDir,
        budget: new AssetBudget(Math.max(0, st.party.budgetUsd * ASSET_SHARE)),
        contentLevel: () => this.safety.partyLevel(this.partyId),
      }),
      gameDir: result.gameDir,
      urlFor: (f) => frameUrl(f.file),
    });
    // UI-8 / AL-4: real frames kitbashed from free library packs in Godot ($0); the router only for an option no pack fits.
    const library = await (this.deps.library ?? openLibrary)((l) => this.log(l));
    if (round !== this.round || this.closed) return;
    const frames: StyleFrameProvider = library
      ? new KitbashStyleFrames({ catalog: library, gameDir: result.gameDir, godot: this.deps.godot ?? process.env.GODOT ?? process.env.BP_GODOT, fallback: generated, urlFor: frameUrl, log: (l) => this.log(l) })
      : generated;
    const realize = new RealizeSession({
      link: this.link,
      gameDir: result.gameDir,
      game: `games/${result.slug}`,
      ideate: ideateFromGameDir(result.gameDir, winner?.oneLine ?? result.slug),
      flowModel: models.flow,
      artDirector: models.art,
      producer: models.producer,
      frames,
      timeoutMs: config.waits.questionMs,
      // T-38: a remix of a Roblox game stays a Roblox game (its folder is already the Rojo project).
      ...((keep) => (keep ? { keep } : {}))(remixKeep(this.deps.gameStore, result.slug) ?? (isRobloxGame(result.gameDir) ? { engine: "roblox" as const, ...keptKit(result.gameDir) } : undefined)),
      harness: {
        runner: this.harness, outDir: join(config.gamesDir, "..", "builds", result.slug),
        record: (taskId, r) => this.boardRecord(taskId, r), onPaused: () => this.sayPaused(),
      },
      onEvent: (e) => {
        if (round === this.round && !this.closed) this.onRealizeEvent(e);
      },
    });
    this.realize = realize;
    try {
      await realize.start();
    } catch (e) {
      if (round === this.round) this.realizeFailed = (e as Error).message;
      this.log(`realize failed to start: ${(e as Error).message}`);
    }
    // The room closed, or a new round began, while the first question was being written.
    if (this.closed || round !== this.round) return;
    this.ticker = setInterval(() => {
      if (this.closed || round !== this.round) return;
      void realize
        .tick()
        .then(() => this.changed())
        .catch((e) => this.log(`realize tick: ${e}`));
      void this.playtest?.tick().catch((e) => this.log(`playtest tick: ${e}`));
    }, 1000);
    this.ticker.unref?.();
    this.changed();
  }

  /** T-28: the Director's new game folder becomes a store game in place (once), credited to this party. */
  private intoStore(slug: string, gameDir: string): void {
    const games = this.deps.gameStore;
    if (!games) return;
    try {
      if (resolve(gameDir) !== games.workspaceDir(slug)) return void this.log(`game store: ${gameDir} is outside ${games.root}, left as a folder`);
      if (!games.exists(slug)) games.adopt(slug, gameDir, { message: "The Director's GameSoul" });
      const others = (games.meta(slug).parties ?? []).filter((p) => p !== this.partyId);
      // Never join a game another party made (its history and its downloads stay theirs).
      if (others.length) return void this.log(`game store: ${slug} belongs to another party; not linked to this one`);
      games.addParty(slug, this.partyId);
      const names = this.link.board().members.map((m) => m.name);
      if (names.length) games.credit(slug, ...names);
    } catch (e) {
      this.log(`game store: ${(e as Error).message}`);
    }
  }

  private onRealizeEvent(e: RealizeEvent): void {
    switch (e.type) {
      case "answer":
        this.answers.push({ step: e.step, label: e.label.slice(0, 280), how: e.how, value: e.value.slice(0, 200), counts: Object.fromEntries(Object.entries(e.counts).filter(([k]) => k.length <= 200).slice(0, 12)), ...(e.defaulted?.length ? { defaulted: e.defaulted.slice(0, 6) } : {}) });
        if (e.step === "artStyle") this.style = e.label;
        break;
      case "style-options":
        this.styleOptions = e.options;
        break;
      case "plan":
        this.plan = { revision: e.revision, approvals: new Map() };
        break;
      case "approval":
        this.plan?.approvals.set(e.memberId, { memberId: e.memberId, approve: e.approve, reason: e.reason });
        break;
      case "plan-approved":
        // After the approval's own Board actions settle.
        setImmediate(() => void this.runBuild());
        break;
      default:
        break;
    }
    this.changed();
  }

  private async runBuild(): Promise<void> {
    const realize = this.realize;
    if (this.closed || !realize || this.build?.status === "running") return;
    const round = this.round;
    const current = () => !this.closed && round === this.round;
    const st = this.link.board();
    const slug = st.party.gameSlug;
    if (!slug) return;
    const host = st.party.hostId;
    const gameDir = join(this.deps.config.gamesDir, slug);
    this.build = { status: "running", detail: "the studio is building, lane by lane" };
    this.changed();
    // T-21: a call-out fix already editing the game finishes first (ready() keeps new ones out now).
    await Promise.allSettled([...this.calloutRuns]);
    if (!current()) return;
    const phase = this.link.act("startPhase", { actorId: host, phase: "implement" });
    if (!phase.ok) this.log(`startPhase implement refused: ${phase.error.code}`);
    // T-38: a Roblox game builds on the Roblox adapter and is played from a downloaded .rbxl.
    const roblox = realize.soul?.engine === "roblox";
    const builder = roblox ? this.robloxBuilder : this.builder;
    try {
      await builder.prepare(gameDir, { kit: realize.soul?.kit?.slug });
      if (!current()) return;
      // UI-8: the assets the party voted to start from go into the game before the first task (Godot library imports).
      if (!roblox) await this.seedStartFrom(gameDir);
      if (!current()) return;
      // early: the first version (T-94); rest: the plan's last tasks after an early one (status and a short note).
      const publish = async (early: boolean, rest = false): Promise<void> => {
        if (!current()) return;
        const out = await builder.publish({ gameDir, slug, board: this.link.board(), playDir: this.deps.config.playDir, ...(early ? { firstPlayable: true } : {}) });
        if (!current()) return;
        this.build = { status: out.ok ? "done" : "failed", playUrl: out.path, ...(out.detail ? { detail: out.detail.slice(0, 1000) } : {}) };
        if (roblox) {
          const place = existsSync(join(this.deps.config.playDir, slug, placeName(slug)));
          this.build.engine = "roblox";
          if (place) this.build.download = { url: `${out.path}${placeName(slug)}`, file: placeName(slug) };
          this.build.publish = robloxPublishStatus();
        }
        if (!this.playtest) this.playtest = this.newPlaytest(slug, gameDir);
        const play = this.link.act("startPhase", { actorId: host, phase: "play" });
        if (!play.ok) this.log(`startPhase play refused: ${play.error.code}`);
        // T-21: call-out tasks that waited for this build go to their lanes' agents now.
        this.callouts?.kick();
        const built = roblox
          ? `It's built for Roblox! Download the .rbxl from the play link and open it in Roblox Studio: ${out.path}`
          : early
          ? `The first version is playable! Open the play link to try it together: ${out.path} The rest of the plan keeps building and shows up live.`
          : rest
            ? "The rest of the plan is built and live."
            : `It's built! Open the play link to try it together: ${out.path}`;
        for (const m of this.link.board().members) {
          this.link.say(m.id, out.ok ? built : `The build finished with problems (${out.detail ?? "see the Board"}). You can still open it: ${out.path}`);
        }
        this.changed();
      };
      // T-94: a fast first version: publish once the first tasks (the core loop) are in; the rest lands live.
      // Only with a live world behind the merge queue: it is then the game folder's one writer, so call-outs
      // and the rest of the plan can run side by side.
      const after = !roblox && this.deps.live && this.deps.mergeQueue !== false ? (this.deps.config.firstPlayableTasks ?? 0) : 0;
      let early: Promise<void> | undefined;
      await realize.build(
        after > 0
          ? {
              after,
              onPlayable: () => (early = publish(true).catch((e) => this.log(`first playable publish: ${(e as Error).message}`))),
              // Friends' own asks first, while this round lasts.
              yieldWhile: () => current() && this.calloutRuns.size > 0,
            }
          : undefined,
      );
      if (!current()) return;
      // After an early version, publish again with the whole plan's verdict (a later task failed, or the early
      // export did), so the status and the play page follow the final game.
      if (early) await early;
      await publish(false, !!early);
    } catch (e) {
      if (!current()) return;
      this.build = { status: "failed", detail: `the build stopped: ${(e as Error).message}`.slice(0, 1000) };
      this.log(this.build.detail!);
    }
    this.changed();
  }

  /** UI-8: imports the won "Start from this" assets into the game folder and tells the party. */
  private async seedStartFrom(gameDir: string): Promise<void> {
    try {
      const catalog = await (this.deps.library ?? openLibrary)((l) => this.log(l));
      if (!catalog) return;
      const seeded = await seedStartFrom({ catalog, gameDir, state: this.link.board(), log: (l) => this.log(l) });
      if (!seeded.length) return;
      const names = seeded.map((a) => a.name);
      const list = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0];
      for (const m of this.link.board().members) this.link.say(m.id, `The build starts from what you picked: ${list} ${names.length > 1 ? "are" : "is"} in the game.`);
    } catch (e) {
      this.log(`start from: ${(e as Error).message}`);
    }
  }

  private newPlaytest(slug: string, gameDir: string): Playtest {
    const { config } = this.deps;
    return new Playtest({
      board: () => this.link.board(),
      say: (memberId, text) => this.hub.say(memberId, text),
      gameDir,
      slug,
      store: new FileFeedbackStore(join(config.gamesDir, "..", "playtests", `${slug}.json`)),
      // T-33: the frozen version's page is built from the frozen game (changes since the build, such as
      // requests and call-outs that went live, are in it), then stored for the gallery.
      preview: storedPreview(
        this.deps.preview ?? rebuiltPreview(new LocalPreview(config.playDir), (i) => this.builder.publish({ gameDir: i.gameDir, slug: i.slug, board: this.link.board(), playDir: config.playDir }), (l) => this.log(l)),
        this.deps.gameStore,
        config.playDir,
        (l) => this.log(l),
      ),
      lanes: () => {
        const focus = new Map((this.realize?.plan?.lanes ?? []).map((l) => [l.id, l.focus]));
        return this.link.board().lanes.map((l) => ({ id: l.id, name: l.name, focus: focus.get(l.id) }));
      },
      pitch: () => this.realize?.soul?.pitch ?? this.link.board().cards.find((c) => c.kind === "merged" || c.kind === "pitch")?.oneLine ?? slug,
      consent: this.models.consent,
      sprintModel: this.models.sprint,
      onProposal: (p, version) => this.onProposal(p, version),
      onChange: () => this.changed(),
      log: (l) => this.log(l),
    });
  }

  /** The Director's next sprint goes through the same plan approval (T-14), then the harness queue and a new build. */
  private async onProposal(p: Proposal, version: number): Promise<void> {
    const realize = this.realize;
    if (!realize?.plan) throw new Error("no plan to build the next sprint on");
    const plan = sprintPlan(realize.plan, p);
    this.sprint = { version, revision: plan.revision, proposal: p };
    await realize.nextSprint(plan, async (prev) => {
      // Sent back: same tasks under a new revision, so the group can re-approve after talking it over [guess].
      const next = { ...prev, revision: prev.revision + 1 };
      if (this.sprint) this.sprint = { ...this.sprint, revision: next.revision };
      return next;
    });
    this.changed();
  }
}

/**
 * T-26: a chat line that asks for a change to the game ("make jumps higher",
 * "can you add more coins"), else undefined. Questions, thanks and small talk
 * are not requests [guess].
 */
export function changeRequest(text: string): string | undefined {
  const t = text.trim().replace(/\s+/g, " ");
  if (t.length < 8 || t.length > 300 || t.endsWith("?")) return undefined;
  const m = /^(?:(?:please|pls|hey|buddy|ok|okay)[,!]?\s+)*(?:(?:can|could|would) you\s+|let'?s\s+|i (?:want|wish|'d like) (?:you )?to\s+)?((?:make|change|add|remove|fix|give|turn|set|double|halve|slow|speed|lower|raise|put)\b.*)$/i.exec(t);
  return m ? m[1]!.replace(/[.!]+$/, "") : undefined;
}

/** The room's gateway factory: one PartyAgents per party. */
/**
 * T-28: a harness run that passed on a store game's workspace is committed to
 * the game's repo (one commit per task); failed runs leave no commit.
 */
export function storeCommits(run: HarnessRunner, games: GameStore | undefined, log: (l: string) => void = () => undefined): HarnessRunner {
  if (!games) return run;
  return async (call) => {
    const r = await run(call);
    const id = basename(resolve(call.gameDir));
    try {
      if (r.status === "passed" && games.exists(id) && resolve(call.gameDir) === games.workspaceDir(id)) {
        games.commit(id, `${call.taskId ? `${call.taskId}: ` : ""}${call.task}`.slice(0, 300));
      }
    } catch (e) {
      log(`game store commit: ${(e as Error).message}`);
    }
    return r;
  };
}

export function partyAgents(deps: AgentDeps): BuddyGatewayFactory {
  return (partyId) => new PartyAgents(partyId, deps);
}

/**
 * T-33: builds the game again (the party's builder: the web export, or the
 * dry page) on the frozen tag's files before the version's page is copied,
 * so a frozen version plays what was frozen, not the game as it was at the
 * last plan build. A failed
 * rebuild only logs: the last build's page is frozen instead, as before.
 */
export function rebuiltPreview(inner: PreviewDeployer, rebuild: (i: { gameDir: string; slug: string }) => Promise<{ ok: boolean; detail?: string }>, log: (l: string) => void = () => undefined): PreviewDeployer {
  return {
    async deploy(i) {
      // The frozen tag's files, not the live folder: a merge that lands after the freeze is not in this version.
      const frozen = checkoutTag(i.gameDir, tagFor(i.version));
      try {
        const r = await rebuild({ ...i, gameDir: frozen ?? i.gameDir });
        if (!r.ok) log(`rebuild of ${i.slug} for v${i.version}: ${r.detail ?? "not ok"}`);
      } catch (e) {
        log(`could not rebuild ${i.slug} for v${i.version}: ${(e as Error).message}`);
      } finally {
        if (frozen) rmSync(frozen, { recursive: true, force: true });
      }
      return inner.deploy(i);
    },
    restore: inner.restore ? (x) => inner.restore!(x) : undefined,
  };
}

/** `git archive <tag>` of a game's repo into a temp folder; undefined when the folder has no such tag. */
function checkoutTag(gameDir: string, tag: string): string | undefined {
  if (!existsSync(join(gameDir, ".git"))) return undefined;
  const dir = mkdtempSync(join(tmpdir(), "bp-frozen-"));
  const tar = spawnSync("git", ["-C", gameDir, "-c", "core.fsmonitor=false", "archive", "--format=tar", `refs/tags/${tag}`], { maxBuffer: 1024 ** 3 });
  const x = tar.status === 0 ? spawnSync("tar", ["-x", "-C", dir], { input: tar.stdout }) : undefined;
  if (!x || x.status !== 0) {
    rmSync(dir, { recursive: true, force: true });
    return undefined;
  }
  return dir;
}

/**
 * T-29: a frozen playtest version's build also goes into the game store's
 * object store (bp-v<n>), where the gallery publishes it from. A failure to
 * store it only logs: the playtest itself goes on (publishing copies the
 * party folder later if it is still there).
 */
export function storedPreview(inner: PreviewDeployer, games: GameStore | undefined, playDir: string, log: (l: string) => void = () => undefined): PreviewDeployer {
  if (!games?.objects) return inner;
  return {
    async deploy(i) {
      const r = await inner.deploy(i);
      try {
        if (games.exists(i.slug)) await games.saveBuild(i.slug, tagFor(i.version), join(playDir, versionFolder(i.slug, i.version)));
      } catch (e) {
        log(`could not store the build of ${i.slug} v${i.version}: ${(e as Error).message}`);
      }
      return r;
    },
    restore: inner.restore ? (x) => inner.restore!(x) : undefined,
  };
}
