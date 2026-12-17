import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { PartyScreen } from "../../party/src/components/PartyScreen";
import { ago } from "../../party/src/components/ContinueWorlds";
import type { WorldSave, WorldsApi, WorldSummary } from "../../party/src/net/worlds";
import { demoBoard, viewFor } from "./fixtures";

const NOW = Date.now();
const worlds: WorldSummary[] = [
  { worldId: "w_1", gameSlug: "crate-doors", lastPlayedAt: NOW - 26 * 3600_000, saves: 3, latest: { saveId: "s_3", savedAt: NOW, gameVersion: "b7", reason: "last-leave" }, notice: "", hasThumbnail: true },
  { worldId: "w_2", gameSlug: "robot-swarm", lastPlayedAt: NOW - 3 * 86400_000, saves: 1, latest: { saveId: "s_9", savedAt: NOW, gameVersion: "a1", reason: "stop" }, notice: "The save was upgraded from world state 1.", hasThumbnail: false },
];
const saves: WorldSave[] = [
  { saveId: "s_3", savedAt: NOW, gameVersion: "b7", stateVersion: 2, reason: "last-leave", restoredFrom: null },
  { saveId: "s_2", savedAt: NOW - 60_000, gameVersion: "b7", stateVersion: 2, reason: "autosave", restoredFrom: null },
];

function fakeApi(over: Partial<WorldsApi> = {}): WorldsApi {
  return {
    list: vi.fn(async () => worlds),
    thumbnail: vi.fn(async () => "blob:thumb"),
    saves: vi.fn(async () => ({ saves, canRestore: true })),
    continueWorld: vi.fn(async () => ({ status: "starting", url: "/play/p1" })),
    restore: vi.fn(async () => ({ restarted: true })),
    ...over,
  };
}

function show(api: WorldsApi, me = "m1") {
  return render(<PartyScreen view={viewFor(demoBoard(), me)} send={vi.fn()} layout="desktop" worlds={api} />);
}

describe("Continue a world", () => {
  it("lists the party's games, last played first, with time, version, thumbnail and notice", async () => {
    show(fakeApi());
    const section = await screen.findByRole("region", { name: "Continue a world" });
    const items = within(section).getAllByRole("listitem");
    expect(items[0]!).toHaveAccessibleName("crate-doors");
    expect(within(items[0]!).getByText(/Last played yesterday · version b7/)).toBeInTheDocument();
    expect(await within(items[0]!).findByRole("presentation")).toHaveAttribute("src", "blob:thumb");
    expect(within(items[1]!).getByText(/upgraded from world state 1/)).toBeInTheDocument();
  });

  it("continue starts the world on the latest save", async () => {
    const api = fakeApi();
    show(api, "ana");
    const item = (await screen.findAllByRole("listitem", { name: "crate-doors" }))[0]!;
    await userEvent.click(within(item).getByRole("button", { name: "Continue" }));
    expect(api.continueWorld).toHaveBeenCalledWith("w_1");
    expect(await within(item).findByRole("status")).toHaveTextContent("World starting");
  });

  it("says why when the world can't start", async () => {
    const api = fakeApi({ continueWorld: vi.fn(async () => Promise.reject(new Error("game servers are not running here yet"))) });
    show(api);
    const item = (await screen.findAllByRole("listitem", { name: "crate-doors" }))[0]!;
    await userEvent.click(within(item).getByRole("button", { name: "Continue" }));
    expect(await within(item).findByRole("status")).toHaveTextContent("Could not start the world: game servers are not running here yet");
  });

  it("only the host sees backups and can restore an older save", async () => {
    const friend = fakeApi();
    const { unmount } = show(friend, "ana");
    await screen.findByRole("region", { name: "Continue a world" });
    expect(screen.queryByRole("button", { name: "Backups" })).toBeNull();
    unmount();

    const api = fakeApi();
    show(api, "m1");
    const item = (await screen.findAllByRole("listitem", { name: "crate-doors" }))[0]!;
    await userEvent.click(within(item).getByRole("button", { name: "Backups" }));
    const list = await within(item).findByRole("list", { name: "Backups of crate-doors" });
    const rows = within(list).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(within(rows[0]!).queryByRole("button", { name: "Restore" })).toBeNull(); // already the latest
    await userEvent.click(within(rows[1]!).getByRole("button", { name: "Restore" }));
    expect(api.restore).toHaveBeenCalledWith("w_1", "s_2");
    expect(await within(item).findByRole("status")).toHaveTextContent("The world restarts on that save");
  });

  it("stays hidden when the party has no worlds or the server has no worlds routes", async () => {
    const api = fakeApi({ list: vi.fn(async () => Promise.reject(new Error("404"))) });
    show(api);
    await vi.waitFor(() => expect(api.list).toHaveBeenCalled());
    expect(screen.queryByRole("region", { name: "Continue a world" })).toBeNull();
  });

  it("formats last played", () => {
    expect(ago(NOW - 10_000, NOW)).toBe("just now");
    expect(ago(NOW - 5 * 60_000, NOW)).toBe("5 min ago");
    expect(ago(NOW - 3 * 3600_000, NOW)).toBe("3 h ago");
    expect(ago(NOW - 30 * 3600_000, NOW)).toBe("yesterday");
    expect(ago(NOW - 4 * 86400_000, NOW)).toBe("4 days ago");
  });
});
