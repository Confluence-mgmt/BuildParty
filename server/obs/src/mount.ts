// mountObs (T-39): the one call the party server makes. It adds, in order:
//
// - a request middleware: a request id (kept from a well-formed incoming
//   `x-request-id`, else made here, sent back in `x-request-id`), the party
//   id from the path, both on every log line made while the request runs;
//   per-route latency and error metrics; one access log line per request,
//   with the query string's secrets masked;
// - GET /metrics: Prometheus text; admin accounts, or `Authorization:
//   Bearer $METRICS_TOKEN` for a scraper. METRICS_PORT also serves it with
//   no auth on METRICS_HOST (default 127.0.0.1), an internal port;
// - GET /api/admin/health: uptime, key metrics, recent errors, disk use, for
//   the admin health page (app/web /admin/health); admins only (or the token);
// - an error middleware at the end of the stack that reports thrown errors
//   (ErrorReporter: Sentry with SENTRY_DSN, else logs) and hands them on;
// - process hooks: uncaught exceptions are reported (the process still
//   crashes as before); console lines become JSON lines in production or
//   with BP_LOG_FORMAT=json.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { monitorEventLoopDelay } from "node:perf_hooks";
import { DiskWatch, type DiskReport } from "./disk.ts";
import { errorReporterFromEnv, type ErrorReporter, type RecentError } from "./errors.ts";
import { bridgeConsole, createLogger, jsonConsoleWanted, logContext, PARTY_ID, type LogContext, type Logger } from "./logger.ts";
import { CONTENT_TYPE, Gauge, HTTP_BUCKETS, Registry } from "./metrics.ts";
import { redactUrl } from "./redact.ts";
import { GATES, partyMetrics, TASK_STATUSES, type GamesLike, type LiveLike, type RoomLike, type SqliteLike } from "./sources.ts";

/** The parts of an Express request this uses. */
export interface ReqLike {
  method: string;
  path: string;
  originalUrl?: string;
  url: string;
  baseUrl?: string;
  route?: { path?: unknown };
  headers: Record<string, string | string[] | undefined>;
  query?: Record<string, unknown>;
}
export interface ResLike {
  statusCode: number;
  headersSent: boolean;
  setHeader(name: string, value: string): unknown;
  on(event: "finish" | "close", fn: () => void): unknown;
  status(code: number): ResLike;
  json(body: unknown): unknown;
  type(t: string): ResLike;
  send(body: string): unknown;
  locals?: Record<string, unknown>;
}
type Next = (err?: unknown) => void;
type Handler = (req: ReqLike, res: ResLike, next: Next) => void;
type ErrorHandler = (err: unknown, req: ReqLike, res: ResLike, next: Next) => void;
export interface AppLike {
  use(fn: Handler): unknown;
  use(fn: ErrorHandler): unknown;
  get(path: string, fn: Handler): unknown;
}

export interface ObsDeps {
  /** The party store: its SQLite handle and party ids. */
  store: { sqlite: SqliteLike; partyIds(): string[] };
  room: (partyId: string) => RoomLike | undefined;
  games?: GamesLike;
  live?: LiveLike;
  config: { databasePath: string; gamesDir: string; playDir: string };
  /** The signed-in account (T-27), for the admin check. */
  accountFor?: (req: never) => { isAdmin: boolean } | undefined;
  env?: NodeJS.ProcessEnv;
  /** T-47: which workers build parties (server/app workersMode); the health page flags "paused". */
  workers?: () => { mode: string; paused: boolean; reason: string };
  logger?: Logger;
  reporter?: ErrorReporter;
  registry?: Registry;
  /** Folders for the disk report (default: from config and env). */
  disk?: DiskWatch;
  now?: () => number;
}

export interface Obs {
  logger: Logger;
  registry: Registry;
  reporter: ErrorReporter;
  disk: DiskWatch;
  health(): Promise<Health>;
}

export interface Health {
  ok: true;
  startedAt: number;
  uptimeSeconds: number;
  node: string;
  version: string | null;
  errorsTo: string;
  metrics: {
    parties: { stored: number; loaded: number; active: number };
    players: number;
    members: number;
    gameServers: { running: number; byStatus: Record<string, number> };
    tasks: Record<string, number>;
    gateFailures: Record<string, number>;
    spend: { lastHourUsd: number; totalUsd: number; lastHourByAgent: Record<string, number> };
    reloads: { ok: number; failed: number; p50Seconds: number | null; p95Seconds: number | null };
    http: { requests: number; errors: number; p95Seconds: number | null };
    process: { rssBytes: number; heapUsedBytes: number; eventLoopP99Ms: number | null };
  };
  recentErrors: RecentError[];
  disk: DiskReport;
  /** T-47: real or dry workers; paused when production has no model key (AI building is paused). */
  workers?: { mode: string; paused: boolean; reason: string };
}

const REQ_ID = /^[A-Za-z0-9._:-]{8,64}$/;
/** Path prefixes that get one route label each when no Express route matched (static files, proxies). */
const PREFIXES = ["play", "worlds", "gallery-files", "gallery-covers", "callout-shots", "patches", "game-files", "assets", "auth", "safety", "api"];
const MAX_ROUTES = 200;

let current: Obs | undefined;
let processHooked = false;
let internal: Server | undefined;

/** The most recently mounted Obs in this process (other modules may log through it). */
export function currentObs(): Obs | undefined {
  return current;
}

export function mountObs(app: AppLike, deps: ObsDeps): Obs {
  const env = deps.env ?? process.env;
  const now = deps.now ?? Date.now;
  const startedAt = now();
  const logger = deps.logger ?? createLogger(env);
  const reporter = deps.reporter ?? errorReporterFromEnv(logger, env);
  const reg = deps.registry ?? new Registry();
  const dataDir = deps.config.databasePath === ":memory:" ? resolve("./data") : dirname(resolve(deps.config.databasePath));
  const gamesDir = resolve(deps.config.gamesDir);
  const disk =
    deps.disk ??
    new DiskWatch({
      volume: dataDir,
      folders: [
        { name: "database", paths: deps.config.databasePath === ":memory:" ? [] : ["", "-wal", "-shm"].map((s) => resolve(deps.config.databasePath) + s) },
        { name: "game repos", paths: [gamesDir] },
        { name: "screenshots", paths: [join(gamesDir, "..", "callouts")] },
        { name: "world saves", paths: [env.WORLDS_DIR || join(dataDir, "worlds")] },
        { name: "builds", paths: [resolve(deps.config.playDir), join(dataDir, "objects")] },
      ],
    });

  // --- metrics
  const http = reg.histogram("bp_http_request_duration_seconds", "HTTP request latency by route", ["method", "route"], HTTP_BUCKETS);
  const requests = reg.counter("bp_http_requests_total", "HTTP requests by route and status", ["method", "route", "status"]);
  const httpErrors = reg.counter("bp_http_errors_total", "HTTP 5xx answers by route", ["method", "route", "status"]);
  const reported = reg.counter("bp_errors_reported_total", "Errors sent to the ErrorReporter, by source", ["source"]);
  const uptime = reg.gauge("bp_process_uptime_seconds", "Seconds since this party server started");
  const rss = reg.gauge("bp_process_resident_memory_bytes", "Resident memory");
  const heap = reg.gauge("bp_process_heap_used_bytes", "V8 heap in use");
  const lag = reg.gauge("bp_event_loop_delay_p99_seconds", "Event loop delay, 99th percentile since the last scrape");
  const info = reg.gauge("bp_build_info", "Build and runtime (value is always 1)", ["version", "node", "errors_to"]);
  const loop = monitorEventLoopDelay({ resolution: 20 });
  loop.enable();
  let lastLagMs: number | null = null;
  reg.collect(() => {
    uptime.set(undefined, Math.round((now() - startedAt) / 1000));
    const m = process.memoryUsage();
    rss.set(undefined, m.rss);
    heap.set(undefined, m.heapUsed);
    if (loop.count > 0) {
      lastLagMs = loop.percentile(99) / 1e6;
      lag.set(undefined, lastLagMs / 1000);
      loop.reset();
    }
    info.set({ version: env.BP_VERSION || "dev", node: process.version, errors_to: reporter.kind }, 1);
  });
  partyMetrics(reg, { sqlite: deps.store.sqlite, partyIds: () => deps.store.partyIds(), room: deps.room, games: deps.games, live: deps.live, now });

  const capture = (err: unknown, ctx: Parameters<ErrorReporter["capture"]>[1] = {}) => {
    reported.inc({ source: ctx.source ?? "app" });
    reporter.capture(err, ctx);
  };

  // --- request middleware: request id, party id, timing, access log
  const routes = new Set<string>();
  const routeOf = (req: ReqLike): string => {
    let label: string;
    const p = req.route?.path;
    if (p !== undefined) label = `${req.baseUrl ?? ""}${Array.isArray(p) ? String(p[0]) : String(p)}`;
    else {
      const seg = req.path.split("/")[1] ?? "";
      label = PREFIXES.includes(seg) ? `/${seg}/*` : req.method === "GET" ? "static" : "unmatched";
    }
    if (!routes.has(label)) {
      if (routes.size >= MAX_ROUTES) return "other";
      routes.add(label);
    }
    return label;
  };
  app.use((req, res, next) => {
    const incoming = req.headers["x-request-id"];
    const reqId = typeof incoming === "string" && REQ_ID.test(incoming) ? incoming : `r_${randomBytes(9).toString("base64url")}`;
    const q = req.query?.party;
    const partyId = PARTY_ID.exec(req.path)?.[0] ?? (typeof q === "string" && PARTY_ID.test(q) ? PARTY_ID.exec(q)![0] : undefined);
    const ctx: LogContext = { reqId, ...(partyId ? { partyId } : {}) };
    res.setHeader("x-request-id", reqId);
    if (res.locals) res.locals.reqId = reqId;
    const t0 = process.hrtime.bigint();
    let done = false;
    const finish = (aborted: boolean) => {
      if (done) return;
      done = true;
      const seconds = Number(process.hrtime.bigint() - t0) / 1e9;
      const route = routeOf(req);
      const status = aborted && !res.headersSent ? 499 : res.statusCode;
      http.observe({ method: req.method, route }, seconds);
      requests.inc({ method: req.method, route, status });
      if (status >= 500) httpErrors.inc({ method: req.method, route, status });
      const quiet = route === "/health" || route === "/metrics";
      logContext.run(ctx, () =>
        logger.log(status >= 500 ? "error" : quiet ? "debug" : "info", "http", {
          method: req.method,
          path: redactUrl(req.originalUrl ?? req.url).slice(0, 300),
          route,
          status,
          ms: Math.round(seconds * 1000),
          ...(aborted ? { aborted: true } : {}),
        }),
      );
    };
    res.on("finish", () => finish(false));
    res.on("close", () => finish(true));
    logContext.run(ctx, () => next());
  });

  // --- admin-only endpoints
  const token = env.METRICS_TOKEN && env.METRICS_TOKEN.length >= 16 ? Buffer.from(env.METRICS_TOKEN) : undefined;
  const allowed = (req: ReqLike, res: ResLike): boolean => {
    const auth = req.headers.authorization;
    if (token && typeof auth === "string" && auth.startsWith("Bearer ")) {
      const given = Buffer.from(auth.slice(7).trim());
      if (given.length === token.length && timingSafeEqual(given, token)) return true;
    }
    let account: { isAdmin: boolean } | undefined;
    try {
      account = deps.accountFor?.(req as never);
    } catch {
      account = undefined;
    }
    if (!account) {
      res.status(401).json({ error: "sign in with an admin account" });
      return false;
    }
    if (!account.isAdmin) {
      res.status(403).json({ error: "admins only" });
      return false;
    }
    return true;
  };

  app.get("/metrics", (req, res, next) => {
    if (!allowed(req, res)) return;
    reg.metricsText().then((text) => void res.type(CONTENT_TYPE).send(text), next);
  });

  const g = (name: string) => reg.get(name) as Gauge | undefined;
  const sumGauge = (name: string) => (g(name)?.entries() ?? []).reduce((t, e) => t + e.value, 0);
  const byLabel = (name: string, label: string) => Object.fromEntries((g(name)?.entries() ?? []).map((e) => [e.labels[label], e.value]));
  const health = async (): Promise<Health> => {
    await reg.refresh();
    const games: Record<string, number> = {};
    for (const e of g("bp_game_servers")?.entries() ?? []) games[e.labels.status] = (games[e.labels.status] ?? 0) + e.value;
    const reloadHist = reg.get("bp_reload_duration_seconds") as import("./metrics.ts").Histogram;
    const reloadCount = reg.get("bp_reloads_total") as import("./metrics.ts").Counter;
    const gates = reg.get("bp_gate_failures_total") as import("./metrics.ts").Counter;
    const lastHour = byLabel("bp_model_spend_usd_last_hour", "agent");
    return {
      ok: true,
      startedAt,
      uptimeSeconds: Math.round((now() - startedAt) / 1000),
      node: process.version,
      version: env.BP_VERSION || null,
      errorsTo: reporter.kind,
      metrics: {
        parties: { stored: g("bp_parties_stored")?.get() ?? 0, loaded: g("bp_parties_loaded")?.get() ?? 0, active: g("bp_parties_active")?.get() ?? 0 },
        players: g("bp_players_connected")?.get() ?? 0,
        members: g("bp_party_members")?.get() ?? 0,
        gameServers: { running: games.running ?? 0, byStatus: games },
        tasks: Object.fromEntries(TASK_STATUSES.map((s) => [s, g("bp_harness_tasks")?.get({ status: s }) ?? 0])),
        gateFailures: Object.fromEntries(GATES.map((x) => [x, gates.get({ gate: x })])),
        spend: {
          lastHourUsd: round2(Object.values(lastHour).reduce((t, v) => t + v, 0)),
          totalUsd: round2(sumGauge("bp_model_spend_usd_total")),
          lastHourByAgent: Object.fromEntries(Object.entries(lastHour).filter(([, v]) => v > 0).map(([k, v]) => [k, round2(v)])),
        },
        reloads: {
          ok: reloadCount.entries().filter((e) => e.labels.result === "ok").reduce((t, e) => t + e.value, 0),
          failed: reloadCount.entries().filter((e) => e.labels.result === "failed").reduce((t, e) => t + e.value, 0),
          p50Seconds: finite(reloadHist.quantile(0.5)),
          p95Seconds: finite(reloadHist.quantile(0.95)),
        },
        http: { requests: requests.total(), errors: httpErrors.total(), p95Seconds: finite(http.quantile(0.95)) },
        process: { rssBytes: rss.get() ?? 0, heapUsedBytes: heap.get() ?? 0, eventLoopP99Ms: lastLagMs === null ? null : Math.round(lastLagMs * 10) / 10 },
      },
      recentErrors: reporter.recent(20),
      disk: await disk.report(),
      ...(deps.workers ? { workers: deps.workers() } : {}),
    };
  };

  app.get("/api/admin/health", (req, res, next) => {
    if (!allowed(req, res)) return;
    health().then((h) => void res.json(h), next);
  });

  // --- the error middleware goes last, after every route the server adds in this tick.
  setImmediate(() =>
    app.use((err: unknown, req: ReqLike, res: ResLike, next: Next) => {
      const status = (err as { status?: unknown; statusCode?: unknown })?.status ?? (err as { statusCode?: unknown })?.statusCode;
      // 4xx thrown by body parsers (too large, bad JSON) are the client's, not ours.
      if (!(typeof status === "number" && status < 500)) capture(err, { source: "http", route: routeOf(req), reqId: res.locals?.reqId as string | undefined });
      next(err);
    }),
  );

  const obs: Obs = { logger, registry: reg, reporter, disk, health };
  current = obs;

  // --- process hooks, once per process; they use the latest mounted Obs.
  if (!processHooked) {
    processHooked = true;
    process.on("uncaughtExceptionMonitor", (err, origin) => {
      const o = current;
      if (!o) return;
      o.registry.counter("bp_errors_reported_total", "Errors sent to the ErrorReporter, by source", ["source"]).inc({ source: "process" });
      o.reporter.capture(err, { source: "process", origin });
    });
    if (jsonConsoleWanted(env)) bridgeConsole(logger);
    const port = Number(env.METRICS_PORT);
    if (Number.isInteger(port) && port > 0) {
      const host = env.METRICS_HOST || "127.0.0.1";
      internal = createServer((rq: IncomingMessage, rs: ServerResponse) => {
        const o = current;
        if (!o || (rq.url ?? "").split("?")[0] !== "/metrics") {
          rs.writeHead(404).end();
          return;
        }
        o.registry.metricsText().then(
          (t) => rs.writeHead(200, { "content-type": CONTENT_TYPE }).end(t),
          () => rs.writeHead(500).end(),
        );
      });
      internal.on("error", (e) => logger.warn("metrics port not opened", { port, reason: e.message }));
      internal.listen(port, host, () => logger.info("metrics on the internal port", { host, port }));
      internal.unref();
    }
  }
  return obs;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
function finite(n: number | undefined): number | null {
  return n === undefined || !Number.isFinite(n) ? null : n;
}
