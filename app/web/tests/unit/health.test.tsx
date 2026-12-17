import { render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { bytes, duration, HealthPage } from "../../party/src/components/HealthPage";
import type { Health, HealthApi } from "../../party/src/net/health";
import { HttpError } from "../../party/src/net/safety";

// T-39: the admin health page over GET /api/admin/health.

export function sampleHealth(over: Partial<Health> = {}): Health {
  return {
    ok: true,
    startedAt: 0,
    uptimeSeconds: 3 * 3600 + 25 * 60,
    node: "v22.23.5",
    version: "1.4.0",
    errorsTo: "logs",
    metrics: {
      parties: { stored: 12, loaded: 5, active: 3 },
      players: 9,
      members: 14,
      gameServers: { running: 2, byStatus: { running: 2, crashed: 1, starting: 0, stopped: 4 } },
      tasks: { todo: 4, doing: 2, review: 1, done: 17, failed: 3 },
      gateFailures: { build: 2, playtest: 3, reviewer: 1 },
      spend: { lastHourUsd: 1.37, totalUsd: 24.5, lastHourByAgent: { studio: 1.2, buddy: 0.17 } },
      reloads: { ok: 11, failed: 1, p50Seconds: 2, p95Seconds: 20 },
      http: { requests: 5230, errors: 2, p95Seconds: 0.05 },
      process: { rssBytes: 310 * 1024 * 1024, heapUsedBytes: 120 * 1024 * 1024, eventLoopP99Ms: 12.4 },
    },
    recentErrors: [{ at: Date.UTC(2026, 11, 17, 18, 0), source: "http", name: "Error", message: "kaput for [email]", reqId: "r_abc", partyId: "p_AbCdEfGhIjKl", route: "/parties/:id" }],
    disk: {
      at: 0,
      volume: { path: "/data", totalBytes: 10 * 1024 ** 3, freeBytes: 6 * 1024 ** 3, usedBytes: 4 * 1024 ** 3, usedRatio: 0.4 },
      folders: [
        { name: "database", path: "/data/party.sqlite", bytes: 42 * 1024 * 1024, files: 3, partial: false, missing: false },
        { name: "game repos", path: "/data/games", bytes: 1.5 * 1024 ** 3, files: 18000, partial: false, missing: false },
        { name: "screenshots", path: "/data/callouts", bytes: 0, files: 0, partial: false, missing: true },
      ],
    },
    ...over,
  };
}

const api = (h: () => Promise<Health>): HealthApi => ({ health: vi.fn(h) });

describe("HealthPage", () => {
  it("shows uptime, the key metrics, disk use and recent errors", async () => {
    render(<HealthPage api={api(async () => sampleHealth())} refreshMs={0} />);
    await screen.findByRole("heading", { name: "Server health" });
    expect(screen.getByText(/Up 3h 25m/)).toBeTruthy();
    expect(within(screen.getByRole("group", { name: "Active parties" })).getByText("3")).toBeTruthy();
    expect(within(screen.getByRole("group", { name: "Players connected" })).getByText("9")).toBeTruthy();
    const games = screen.getByRole("group", { name: "Game servers running" });
    expect(within(games).getByText("1 crashed")).toBeTruthy();
    expect(games.className).toContain("health-warn");
    expect(within(screen.getByRole("group", { name: "Spend, last hour" })).getByText("$1.37")).toBeTruthy();
    expect(within(screen.getByRole("group", { name: "Tasks in progress" })).getByText("3")).toBeTruthy();
    expect(within(screen.getByRole("group", { name: "Gate failures" })).getByText("build 2, playtest 3, reviewer 1")).toBeTruthy();
    expect(within(screen.getByRole("group", { name: "Hot reloads" })).getByText(/median 2 s, p95 20 s/)).toBeTruthy();
    expect(screen.getByRole("meter", { name: "Data volume used" }).getAttribute("aria-valuenow")).toBe("40");
    expect(screen.getByText("4.0 GB of 10 GB used, 6.0 GB free")).toBeTruthy();
    expect(screen.getByText("1.5 GB")).toBeTruthy();
    expect(screen.getByText("none yet")).toBeTruthy();
    expect(screen.getByText("Error: kaput for [email]")).toBeTruthy();
    expect(screen.getByText(/party p_AbCdEfGhIjKl · request r_abc/)).toBeTruthy();
    expect(screen.getByText(/the logs only \(no SENTRY_DSN\)/)).toBeTruthy();
  });

  it("says when there are no errors and when Sentry is on", async () => {
    render(<HealthPage api={api(async () => sampleHealth({ recentErrors: [], errorsTo: "sentry" }))} refreshMs={0} />);
    await screen.findByText("No errors since the server started.");
    expect(screen.getByText(/Sentry and the logs/)).toBeTruthy();
  });

  it("is for admins only", async () => {
    const { unmount } = render(<HealthPage api={api(async () => Promise.reject(new HttpError(401, "sign in")))} refreshMs={0} />);
    await screen.findByText(/Sign in with an admin account/);
    unmount();
    render(<HealthPage api={api(async () => Promise.reject(new HttpError(403, "admins only")))} refreshMs={0} />);
    await screen.findByText("This page is for admins only.");
  });

  it("refreshes, and keeps the last numbers when a refresh fails", async () => {
    let n = 0;
    const a = api(async () => {
      n++;
      if (n === 2) throw new Error("server busy");
      return sampleHealth({ uptimeSeconds: n * 60 });
    });
    render(<HealthPage api={a} refreshMs={20} />);
    await screen.findByText(/Up 1m 0s/);
    await screen.findByText("Refresh failed: server busy");
    await waitFor(() => expect(screen.getByText(/Up 3m 0s/)).toBeTruthy(), { timeout: 2000 });
  });
});

describe("formatting", () => {
  it("bytes and durations", () => {
    expect(bytes(0)).toBe("0 B");
    expect(bytes(1536)).toBe("1.5 KB");
    expect(bytes(42 * 1024 * 1024)).toBe("42 MB");
    expect(duration(5)).toBe("5s");
    expect(duration(250)).toBe("4m 10s");
    expect(duration(2 * 86400 + 3 * 3600)).toBe("2d 3h");
  });
});
