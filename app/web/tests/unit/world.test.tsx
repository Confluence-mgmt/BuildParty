import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { PROTOCOL_VERSION, type PartyGame } from "@buildparty/protocol";
import { reducePartyView, initialView } from "../../party/src/lib/partyState";
import { worldLink, worldSocketUrl } from "../../party/src/lib/world";
import { renderParty } from "./fixtures";

const running: PartyGame = { status: "running", url: "/play/p1", version: "main", gameSlug: "mp-smoke", token: "tok", players: 2, restarts: 0 };

describe("T-22 game world", () => {
  it("Join world asks the server to start the world", async () => {
    const { send } = renderParty();
    const world = screen.getByRole("region", { name: "Game world" });
    expect(within(world).getByText("No world yet.")).toBeInTheDocument();
    await userEvent.click(within(world).getByRole("button", { name: "Join world" }));
    expect(send).toHaveBeenLastCalledWith({ v: PROTOCOL_VERSION, type: "join-world" });
  });

  it("while starting the button waits", () => {
    renderParty({ view: { game: { ...running, status: "starting", players: 0 } } });
    expect(screen.getByRole("button", { name: "Starting world…" })).toBeDisabled();
  });

  it("a running world is a link to its web build with the party's server and token, and who I am", () => {
    const { board } = renderParty({ view: { game: running } });
    const world = screen.getByRole("region", { name: "Game world" });
    const link = within(world).getByRole("link", { name: "Join world" });
    const name = board.members.find((m) => m.id === "m1")!.name;
    const href = link.getAttribute("href")!;
    expect(href.startsWith("/worlds/mp-smoke/index.html#server=ws%3A%2F%2Flocalhost%3A3000%2Fplay%2Fp1&token=tok".replace("localhost%3A3000", encodeURIComponent(window.location.host)))).toBe(true);
    // T-24d: no member id in the link (the world takes it from the ticket); the name is for the name tag.
    const q = new URLSearchParams(new URL(href, "http://x").hash.slice(1));
    expect(q.get("member")).toBeNull();
    expect(q.get("name")).toBe(name);
    expect(within(world).getByText(/2 playing/)).toBeInTheDocument();
  });

  it("a crashed world says why and offers Join world again", () => {
    renderParty({ view: { game: { ...running, status: "crashed", players: 0, error: "exited (code 3)" } } });
    expect(screen.getByText(/exited \(code 3\)/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Join world" })).toBeEnabled();
  });

  it("wss:// behind https, and full URLs (Edgegap) as they are", () => {
    expect(worldSocketUrl(running, { protocol: "https:", host: "party.example" })).toBe("wss://party.example/play/p1");
    expect(worldSocketUrl({ url: "wss://x.edgegap.net:31555" }, { protocol: "https:", host: "party.example" })).toBe("wss://x.edgegap.net:31555");
    expect(worldLink(running, { protocol: "https:", host: "party.example" })).toBe("/worlds/mp-smoke/index.html#server=wss%3A%2F%2Fparty.example%2Fplay%2Fp1&token=tok&fresh=1");
    expect(worldLink(running, { protocol: "https:", host: "party.example" }, { id: "m-2", name: "Sam & co" } as { name?: string }))
      .toBe("/worlds/mp-smoke/index.html#server=wss%3A%2F%2Fparty.example%2Fplay%2Fp1&token=tok&name=Sam+%26+co&fresh=1");
  });

  it("T-26: a party's own game opens its own web build at the world's base", () => {
    const own = { ...running, version: "v2", web: "/party-worlds/p1/0123abcd/v2/index.html" };
    expect(worldLink(own, { protocol: "https:", host: "party.example" }, { name: "Ben" }))
      .toBe("/party-worlds/p1/0123abcd/v2/index.html#server=wss%3A%2F%2Fparty.example%2Fplay%2Fp1&token=tok&name=Ben&fresh=1&base=v2");
    // Anything that is not a party build path falls back to the image's build.
    expect(worldLink({ ...running, web: "https://evil.example/x.html" }, { protocol: "https:", host: "party.example" })).toMatch(/^\/worlds\/mp-smoke\/index\.html#/);
  });

  it("T-26: a party's own game opens its own web build at the world's base", () => {
    const own = { ...running, version: "v2", web: "/party-worlds/p1/0123abcd/v2/index.html" };
    expect(worldLink(own, { protocol: "https:", host: "party.example" }, { name: "Ben" }))
      .toBe("/party-worlds/p1/0123abcd/v2/index.html#server=wss%3A%2F%2Fparty.example%2Fplay%2Fp1&token=tok&name=Ben&fresh=1&base=v2");
    // Anything that is not a party build path falls back to the image's build.
    expect(worldLink({ ...running, web: "https://evil.example/x.html" }, { protocol: "https:", host: "party.example" })).toMatch(/^\/worlds\/mp-smoke\/index\.html#/);
  });

  it("the game message lands in the view", () => {
    const v = reducePartyView(initialView(), { type: "server", msg: { v: PROTOCOL_VERSION, type: "game", game: running } });
    expect(v.game).toEqual(running);
    expect(reducePartyView(v, { type: "server", msg: { v: PROTOCOL_VERSION, type: "game", game: null } }).game).toBeUndefined();
  });
});
