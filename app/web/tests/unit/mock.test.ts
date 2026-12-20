// @vitest-environment node
/**
 * The client's network layer (connectColyseus) against the mock server, which
 * follows T-10's wire convention: welcome, full state, then seq patches.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PROTOCOL_VERSION, type BoardState, type ServerMessage } from "@buildparty/protocol";
import { startMockServer, type MockServer } from "../../mock/server";
import { connectColyseus, joinAttempts, parseWelcome, type Welcome } from "../../party/src/net/connection";
import { initialView, reducePartyView, type PartyView } from "../../party/src/lib/partyState";

const v = PROTOCOL_VERSION;
let mock: MockServer;

beforeAll(async () => {
  mock = await startMockServer(0);
  vi.stubGlobal("window", { location: { origin: "http://unused" } });
  vi.stubEnv("VITE_PARTY_SERVER", mock.url);
});
afterAll(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  await mock?.close();
});

async function until<T>(get: () => T | undefined, ms = 3000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const x = get();
    if (x !== undefined && x !== false) return x;
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 20));
  }
}

function member(req: Parameters<typeof connectColyseus>[0]) {
  const box: { view: PartyView; welcome?: Welcome } = { view: initialView() };
  const handlers = {
    onWelcome: (w: Welcome) => {
      box.welcome = w;
      box.view = reducePartyView(box.view, { type: "connected", me: w.memberId });
    },
    onMessage: (msg: ServerMessage) => (box.view = reducePartyView(box.view, { type: "server", msg })),
    onLeave: (reason: string) => (box.view = reducePartyView(box.view, { type: "disconnected", reason })),
  };
  return connectColyseus(req, handlers).then((link) => ({ link, box }));
}

describe("joinAttempts and parseWelcome", () => {
  it("sends exactly one credential per attempt, member token first", () => {
    expect(joinAttempts({ partyId: "p", name: "A", inviteToken: "i", memberToken: "m" })).toEqual([
      { v, type: "join", name: "A", memberToken: "m" },
      { v, type: "join", name: "A", inviteToken: "i" },
    ]);
    expect(joinAttempts({ partyId: "p", name: "A", inviteToken: "i", hostToken: "h" })[0]).toEqual({ v, type: "join", name: "A", hostToken: "h" });
    expect(joinAttempts({ partyId: "p", name: "A" })).toEqual([{ v, type: "join", name: "A" }]);
  });
  it("accepts only well-formed welcomes", () => {
    const full = { v: PROTOCOL_VERSION, type: "welcome", partyId: "p1", memberId: "m1", memberToken: "t", maxMembers: 6 };
    expect(parseWelcome(full)).toEqual({ memberId: "m1", memberToken: "t" });
    expect(parseWelcome({ type: "welcome", memberId: "m1", memberToken: "t" })).toBeUndefined();
    expect(parseWelcome({ type: "welcome", memberId: 3 })).toBeUndefined();
    expect(parseWelcome(null)).toBeUndefined();
  });
});

describe("client network layer against the mock server", () => {
  it("host and friend join, see each other's votes live, and a member token rejoins", async () => {
    const res = await fetch(`${mock.url}/parties`, { method: "POST", body: JSON.stringify({ hostName: "Mike" }) });
    expect(res.status).toBe(201);
    const party = (await res.json()) as { partyId: string; inviteToken: string; hostToken: string };
    const invite = (await (await fetch(`${mock.url}/invite/${party.inviteToken}`)).json()) as { partyId: string; hostName: string };
    expect(invite).toMatchObject({ partyId: party.partyId, hostName: "Mike" });

    const host = await member({ partyId: party.partyId, name: "Mike", hostToken: party.hostToken });
    const ana = await member({ partyId: party.partyId, name: "Ana", inviteToken: party.inviteToken });
    await until(() => host.box.view.board?.members.length === 2);
    expect(host.box.view.me).toBe("host");
    const anaId = await until(() => ana.box.welcome?.memberId);
    expect(anaId).not.toBe("host");

    await fetch(`${mock.url}/mock/parties/${party.partyId}/cards`, {
      method: "POST",
      body: JSON.stringify({ title: "Glow garden", oneLine: "Grow mushrooms" }),
    });
    const card = await until(() => ana.box.view.board?.cards[0]);
    ana.link.send({ v, type: "vote", cardId: card.id, value: 1 });
    await until(() => host.box.view.board?.cards[0]?.votes[anaId] === 1);

    // An invalid action comes back as a notice for the sender only.
    ana.link.send({ v, type: "start-phase", phase: "ideate" });
    const notice = await until(() => ana.box.view.notices[0]);
    expect(notice.text).toMatch(/host/);
    expect(host.box.view.notices).toHaveLength(0);

    // The mock buddy posts a pitch on "pitch: ..." and answers only its member.
    ana.link.send({ v, type: "chat-to-buddy", text: "pitch: Robot swarm - hold off tiny robots" });
    await until(() => host.box.view.board?.cards.some((c) => c.title === "Robot swarm"));
    await until(() => ana.box.view.chat.find((m) => m.from === "buddy"));
    expect(host.box.view.chat).toHaveLength(0);

    // A second tab with the member token is the same member, with the same Board.
    const anaTab2 = await member({ partyId: party.partyId, name: "Ana", memberToken: ana.box.welcome!.memberToken });
    await until(() => anaTab2.box.view.board);
    expect(anaTab2.box.welcome?.memberId).toBe(anaId);
    expect((anaTab2.box.view.board as BoardState).members).toHaveLength(2);
    expect(host.box.view.seq).toBe(anaTab2.box.view.seq);

    for (const m of [host, ana, anaTab2]) m.link.leave();
  });

  it("falls back to the invite when the server forgot the member token", async () => {
    const res = await fetch(`${mock.url}/parties`, { method: "POST", body: JSON.stringify({ hostName: "Mike" }) });
    const party = (await res.json()) as { partyId: string; inviteToken: string };
    const m = await member({ partyId: party.partyId, name: "Ana", memberToken: "forgotten", inviteToken: party.inviteToken });
    await until(() => m.box.welcome);
    m.link.leave();
  });

  it("a refused join leaves the room's drop and leave handlers clean, and the others stay online", async () => {
    // The refused client never got a seat (no memberId). Colyseus still calls
    // onDrop and then onLeave for it; those must not throw "reading 'memberId'".
    const res = await fetch(`${mock.url}/parties`, { method: "POST", body: JSON.stringify({ hostName: "Mike" }) });
    const party = (await res.json()) as { partyId: string; hostToken: string; inviteToken: string };
    const host = await member({ partyId: party.partyId, name: "Mike", hostToken: party.hostToken });
    const ana = await member({ partyId: party.partyId, name: "Ana", inviteToken: party.inviteToken });
    await until(() => host.box.view.board?.members.length === 2);
    const errors: string[] = [];
    const spy = vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => void errors.push(a.map(String).join(" ")));
    try {
      await expect(member({ partyId: party.partyId, name: "Eve", memberToken: "forgotten" })).rejects.toThrow();
      await new Promise((r) => setTimeout(r, 200));
    } finally {
      spy.mockRestore();
    }
    expect(errors.filter((e) => /memberId|onDrop|onLeave/.test(e))).toEqual([]);
    expect(host.box.view.board?.members.map((m) => [m.name, m.connected])).toEqual([
      ["Mike", true],
      ["Ana", true],
    ]);
    for (const m of [host, ana]) m.link.leave();
  });

  it("refuses a join without a valid token", async () => {
    const res = await fetch(`${mock.url}/parties`, { method: "POST", body: JSON.stringify({ hostName: "Mike" }) });
    const party = (await res.json()) as { partyId: string };
    await expect(member({ partyId: party.partyId, name: "Eve", inviteToken: "nope" })).rejects.toThrow();
  });
});
