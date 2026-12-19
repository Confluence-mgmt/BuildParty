import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { parseServerMessage, PROTOCOL_VERSION, type WorldMsg } from "@buildparty/protocol";
import { initialView, reducePartyView } from "../../party/src/lib/partyState";
import { WorldToast } from "../../party/src/components/WorldToast";
import { renderParty } from "./fixtures";

const msg = (reload: WorldMsg["reload"]): WorldMsg => ({ v: PROTOCOL_VERSION, type: "world", reload });
const reloading = msg({ event: "world.reloading", path: "live", what: "scripts/player.gd", who: "Ana", task: "faster hero", taskId: "P-01" });
const reloaded = msg({ event: "world.reloaded", path: "live", what: "scripts/player.gd", who: "Ana", version: "v1+1", patch: "p1-ab", ms: 4200 });
const failed = msg({ event: "world.reload_failed", path: "live", what: "kit/enemy.gd", who: "Ben", reason: "script kit/enemy.gd does not load", rollbackVersion: "v1+1" });

describe("T-20b world reload events", () => {
  it("the three events are valid protocol messages and land in the view", () => {
    for (const m of [reloading, reloaded, failed]) expect(parseServerMessage(m).success).toBe(true);
    expect(parseServerMessage({ ...reloaded, reload: { ...reloaded.reload, ms: -1 } }).success).toBe(false);
    let v = reducePartyView(initialView(), { type: "server", msg: reloading });
    expect(v.reload?.event).toBe("world.reloading");
    v = reducePartyView(v, { type: "server", msg: reloaded });
    expect(v.reload).toMatchObject({ event: "world.reloaded", version: "v1+1" });
  });

  it("reloading shows a toast; reloaded says how long and hides itself", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const view = reducePartyView(initialView(), { type: "server", msg: reloading });
      const { rerender } = render(<WorldToast reload={view.reload} />);
      expect(screen.getByRole("status")).toHaveTextContent("Updating the world live: scripts/player.gd (asked by Ana)…");
      const done = reducePartyView(view, { type: "server", msg: reloaded });
      rerender(<WorldToast reload={done.reload} />);
      expect(screen.getByRole("status")).toHaveTextContent("Live update in 4.2 s: scripts/player.gd.");
      await act(async () => {
        vi.advanceTimersByTime(6500);
      });
      expect(screen.queryByText(/Live update in/)).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("the party screen shows the toast", () => {
    const view = reducePartyView(initialView(), { type: "server", msg: reloading });
    renderParty({ view: { reload: view.reload } });
    expect(screen.getByText("Updating the world live: scripts/player.gd (asked by Ana)…")).toBeInTheDocument();
  });

  it("a failed reload stays as an alert with the rollback version until dismissed", async () => {
    const view = reducePartyView(initialView(), { type: "server", msg: failed });
    renderParty({ view: { reload: view.reload } });
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("could not go live: script kit/enemy.gd does not load. The world is back on v1+1");
    await userEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
