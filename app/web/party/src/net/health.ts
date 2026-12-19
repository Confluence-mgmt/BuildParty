// T-39: the admin health page's data, from GET /api/admin/health (server/obs). Admins only.
import { partyServerUrl } from "./config";
import { HttpError } from "./safety";

export interface FolderUse {
  name: string;
  path: string;
  bytes: number;
  files: number;
  partial: boolean;
  missing: boolean;
}

export interface RecentError {
  at: number;
  source: string;
  name: string;
  message: string;
  reqId: string | null;
  partyId: string | null;
  route?: string;
  eventId?: string;
}

export interface Health {
  ok: true;
  startedAt: number;
  uptimeSeconds: number;
  node: string;
  version: string | null;
  /** "sentry" when SENTRY_DSN is set, else "logs". */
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
  /** T-47: real or dry workers; paused when production has no model key. */
  workers?: { mode: string; paused: boolean; reason: string };
  disk: {
    at: number;
    volume?: { path: string; totalBytes: number; freeBytes: number; usedBytes: number; usedRatio: number };
    folders: FolderUse[];
  };
}

export interface HealthApi {
  health(): Promise<Health>;
}

export function httpHealthApi(base = partyServerUrl()): HealthApi {
  return {
    async health() {
      const res = await fetch(`${base}/api/admin/health`, { credentials: "include" });
      if (!res.ok) {
        let text = `${res.status} ${res.statusText}`;
        try {
          text = ((await res.json()) as { error?: string }).error ?? text;
        } catch {
          /* not JSON */
        }
        throw new HttpError(res.status, text);
      }
      return (await res.json()) as Health;
    },
  };
}
