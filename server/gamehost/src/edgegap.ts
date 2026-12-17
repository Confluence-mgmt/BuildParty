/**
 * Edgegap adapter (T-22): one Edgegap deployment per party. Active only when
 * EDGEGAP_TOKEN exists (see createGameHostFromEnv). The game-server image is
 * built and registered by bin/edgegap-push.sh as application version
 * "<gameSlug>-<version>".
 *
 * API (docs.edgegap.com, read 2026-12-17; not yet tried live, no token):
 * - POST /v2/deployments {application, version, users[{user_type, user_data}],
 *   environment_variables[{key, value, is_hidden}], tags} -> 202 {request_id}
 * - GET  /v1/status/{request_id} -> {running, current_status, fqdn, error,
 *   error_detail, ports: {<name>: {external, internal, protocol, tls_upgrade, link}}}
 * - DELETE /v1/stop/{request_id} -> 200 or 202 (410 when already gone)
 * - Auth header: "Authorization: token <EDGEGAP_TOKEN>"
 */
import type { GameHost, GameInfo, LogLine, StartRequest, StartResult } from "./types.ts";
import { checkId, copyInfo, Emitter, LogBook, newGameToken, sleep } from "./util.ts";

export type FetchLike = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<{
  status: number;
  ok: boolean;
  json(): Promise<unknown>;
  text(): Promise<string>;
}>;

export interface EdgegapOptions {
  token: string;
  /** Edgegap application name (bin/edgegap-push.sh creates versions under it). */
  app: string;
  baseUrl?: string;
  /** Name of the WebSocket port in the app version. */
  portName?: string;
  /** Used for placement when a start has no player IPs: "lat,lon" [guess: US East]. */
  fallbackLocation?: string;
  pollMs?: number;
  /** Give up waiting for "running" after this long. */
  readyTimeoutMs?: number;
  fetch?: FetchLike;
  logs?: LogBook;
}

interface Deployment {
  info: GameInfo;
  requestId?: string;
  gen: number;
}

export interface EdgegapStartRequest extends StartRequest {
  /** Players' public IPs: Edgegap picks the closest location. */
  playerIps?: string[];
}

export class EdgegapGameHost implements GameHost {
  readonly kind = "edgegap" as const;
  private deps = new Map<string, Deployment>();
  private changes = new Emitter<GameInfo>();
  private readonly logBook: LogBook;
  private readonly fetch: FetchLike;
  private readonly base: string;

  constructor(private readonly o: EdgegapOptions) {
    if (!o.token) throw new Error("EdgegapGameHost needs EDGEGAP_TOKEN");
    this.logBook = o.logs ?? new LogBook();
    this.fetch = o.fetch ?? (globalThis.fetch as unknown as FetchLike);
    this.base = (o.baseUrl ?? "https://api.edgegap.com").replace(/\/+$/, "");
  }

  private headers(): Record<string, string> {
    return { authorization: `token ${this.o.token}`, "content-type": "application/json" };
  }

  private log(partyId: string, line: string): void {
    this.logBook.add(partyId, "host", line);
  }

  private set(d: Deployment, patch: Partial<GameInfo>): void {
    Object.assign(d.info, patch);
    if ("error" in patch && patch.error === undefined) delete d.info.error;
    this.changes.emit(copyInfo(d.info));
  }

  async start(req: EdgegapStartRequest): Promise<StartResult> {
    checkId("party id", req.partyId);
    checkId("game", req.gameSlug);
    const cur = this.deps.get(req.partyId);
    if (cur && (cur.info.status === "starting" || cur.info.status === "running")) {
      if (cur.info.gameSlug === req.gameSlug && cur.info.version === req.version) return { url: cur.info.url, token: cur.info.token };
      await this.stop(req.partyId, "switching game");
    }
    const token = newGameToken();
    const d: Deployment = {
      info: { partyId: req.partyId, gameSlug: req.gameSlug, version: req.version, host: "edgegap", status: "starting", url: "", token, restarts: 0 },
      gen: (cur?.gen ?? 0) + 1,
    };
    this.deps.set(req.partyId, d);
    const users = req.playerIps?.length
      ? req.playerIps.slice(0, 6).map((ip) => ({ user_type: "ip_address", user_data: { ip_address: ip } }))
      : [{ user_type: "geo_coordinates", user_data: geo(this.o.fallbackLocation ?? "39.04,-77.49") }];
    const body = {
      application: this.o.app,
      version: edgegapVersionName(req.gameSlug, req.version),
      users,
      environment_variables: [
        { key: "BP_GAME_TOKEN", value: token, is_hidden: true },
        { key: "BP_PARTY_ID", value: req.partyId, is_hidden: false },
      ],
      tags: ["buildparty", `party-${req.partyId}`],
    };
    this.set(d, {});
    const res = await this.fetch(`${this.base}/v2/deployments`, { method: "POST", headers: this.headers(), body: JSON.stringify(body) });
    const json = (await res.json().catch(() => ({}))) as { request_id?: string; message?: string };
    if (res.status !== 202 && !(res.ok && json.request_id)) {
      const why = `Edgegap refused the deployment (${res.status}${json.message ? `: ${json.message}` : ""})`;
      this.log(req.partyId, why);
      this.set(d, { status: "crashed", error: why });
      throw new Error(why);
    }
    d.requestId = json.request_id;
    this.log(req.partyId, `deployment ${d.requestId} requested (${body.version})`);
    void this.poll(d, d.gen);
    return { url: d.info.url, token };
  }

  private async poll(d: Deployment, gen: number): Promise<void> {
    const end = Date.now() + (this.o.readyTimeoutMs ?? 180_000);
    const portName = this.o.portName ?? "gameport";
    while (Date.now() < end) {
      if (gen !== d.gen || d.info.status !== "starting") return;
      try {
        const res = await this.fetch(`${this.base}/v1/status/${encodeURIComponent(d.requestId!)}`, { headers: this.headers() });
        const s = (await res.json()) as EdgegapStatus;
        if (gen !== d.gen || d.info.status !== "starting") return;
        if (s.error) {
          const why = `Edgegap deployment failed: ${s.error_detail || s.current_status || "unknown error"}`;
          this.log(d.info.partyId, why);
          return this.set(d, { status: "crashed", error: why });
        }
        if (s.running) {
          const port = s.ports?.[portName] ?? Object.values(s.ports ?? {})[0];
          if (!port || !s.fqdn) {
            const why = `Edgegap deployment has no "${portName}" port`;
            this.log(d.info.partyId, why);
            return this.set(d, { status: "crashed", error: why });
          }
          const url = `${port.tls_upgrade ? "wss" : "ws"}://${s.fqdn}:${port.external}`;
          this.log(d.info.partyId, `running at ${url}`);
          return this.set(d, { status: "running", url, error: undefined });
        }
      } catch (e) {
        this.log(d.info.partyId, `status check failed: ${(e as Error).message}`);
      }
      await sleep(this.o.pollMs ?? 2_000);
    }
    if (gen === d.gen && d.info.status === "starting") {
      this.log(d.info.partyId, "gave up waiting for the deployment");
      await this.delete(d);
      this.set(d, { status: "crashed", error: "the Edgegap deployment did not become ready in time" });
    }
  }

  private async delete(d: Deployment): Promise<void> {
    if (!d.requestId) return;
    try {
      const res = await this.fetch(`${this.base}/v1/stop/${encodeURIComponent(d.requestId)}`, { method: "DELETE", headers: this.headers() });
      this.log(d.info.partyId, `stop ${d.requestId}: ${res.status}`);
    } catch (e) {
      this.log(d.info.partyId, `stop ${d.requestId} failed: ${(e as Error).message}`);
    }
  }

  async stop(partyId: string, reason = "stopped"): Promise<void> {
    const d = this.deps.get(partyId);
    if (!d || d.info.status === "stopped" || d.info.status === "crashed") return;
    d.gen++;
    this.log(partyId, `stop: ${reason}`);
    await this.delete(d);
    this.set(d, { status: "stopped" });
  }

  status(partyId: string): GameInfo | undefined {
    const d = this.deps.get(partyId);
    return d ? copyInfo(d.info) : undefined;
  }

  logs(partyId: string, limit?: number): LogLine[] {
    return this.logBook.get(partyId, limit);
  }

  onChange(listener: (info: GameInfo) => void): () => void {
    return this.changes.on(listener);
  }

  async close(): Promise<void> {
    await Promise.all([...this.deps.keys()].map((id) => this.stop(id, "shutting down")));
  }
}

interface EdgegapStatus {
  running?: boolean;
  current_status?: string;
  error?: boolean;
  error_detail?: string;
  fqdn?: string;
  ports?: Record<string, { external: number; internal: number; protocol?: string; tls_upgrade?: boolean; link?: string }>;
}

/** Edgegap version names allow letters, digits, "-", "_" and "." [guess, kept conservative]. */
export function edgegapVersionName(gameSlug: string, version: string): string {
  return `${gameSlug}-${version}`.replace(/[^A-Za-z0-9._-]/g, "-").slice(0, 64);
}

function geo(raw: string): { latitude: number; longitude: number } {
  const [lat, lon] = raw.split(",").map((x) => Number(x.trim()));
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) throw new Error(`EDGEGAP_LOCATION must be "lat,lon", got ${raw}`);
  return { latitude: lat!, longitude: lon! };
}
