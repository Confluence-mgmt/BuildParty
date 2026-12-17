import { describe, expect, it } from "vitest";
import { PROTOCOL_VERSION } from "@buildparty/protocol";
import { initialView, reducePartyView } from "../../party/src/lib/partyState";
import { hostOnly } from "../../mock/demo";

const v = PROTOCOL_VERSION;

describe("reducePartyView", () => {
  const full = hostOnly();

  it("takes a full state, then patches in order", () => {
    let s = reducePartyView(initialView(), { type: "connected", me: "m1" });
    expect(s.status).toBe("connected");
    s = reducePartyView(s, { type: "server", msg: { v, type: "state", seq: 1, full } });
    expect(s.board?.party.id).toBe("p1");
    s = reducePartyView(s, {
      type: "server",
      msg: { v, type: "state", seq: 2, patch: [{ op: "replace", path: "/party/phase", value: "ideate" }] },
    });
    expect(s.board?.party.phase).toBe("ideate");
    expect(s.seq).toBe(2);
  });

  it("ignores patches that arrive before the first full state", () => {
    const s = reducePartyView(initialView(), {
      type: "server",
      msg: { v, type: "state", seq: 3, patch: [{ op: "replace", path: "/party/phase", value: "ideate" }] },
    });
    expect(s.status).toBe("connecting");
    expect(s.board).toBeUndefined();
  });

  it("marks the view stale on a seq gap and keeps the old board", () => {
    let s = reducePartyView(initialView(), { type: "server", msg: { v, type: "state", seq: 1, full } });
    s = reducePartyView(s, {
      type: "server",
      msg: { v, type: "state", seq: 5, patch: [{ op: "replace", path: "/party/phase", value: "ideate" }] },
    });
    expect(s.status).toBe("stale");
    expect(s.board?.party.phase).toBe("lobby");
    s = reducePartyView(s, { type: "server", msg: { v, type: "state", seq: 9, full } });
    expect(s.status).toBe("connected");
    expect(s.seq).toBe(9);
  });

  it("keeps my chat and my buddy's replies, and the typing flag in between", () => {
    let s = reducePartyView(initialView(), { type: "connected", me: "m1" });
    s = reducePartyView(s, { type: "chat-sent", text: "a cozy mushroom game" });
    expect(s.buddyTyping).toBe(true);
    expect(s.chat.at(-1)).toMatchObject({ from: "me", text: "a cozy mushroom game" });
    s = reducePartyView(s, {
      type: "server",
      msg: { v, type: "buddy-say", memberId: "other", buddyName: "Moss", text: "not for you" },
    });
    expect(s.chat).toHaveLength(1);
    s = reducePartyView(s, {
      type: "server",
      msg: { v, type: "buddy-say", memberId: "m1", buddyName: "Pip", text: "Love it. Who tends the garden?" },
    });
    expect(s.buddyTyping).toBe(false);
    expect(s.chat.at(-1)).toMatchObject({ from: "buddy", buddyName: "Pip" });
  });

  it("stops the typing indicator after a timeout", () => {
    let s = reducePartyView(initialView(), { type: "chat-sent", text: "hi" });
    s = reducePartyView(s, { type: "typing-timeout" });
    expect(s.buddyTyping).toBe(false);
  });

  it("collects notices and dismisses them", () => {
    let s = reducePartyView(initialView(), {
      type: "server",
      msg: { v, type: "notice", level: "warn", code: "lane-taken", text: "That lane is taken" },
    });
    expect(s.notices).toHaveLength(1);
    s = reducePartyView(s, { type: "dismiss-notice", id: s.notices[0]!.id });
    expect(s.notices).toHaveLength(0);
  });

  it("records a lost connection", () => {
    const s = reducePartyView(initialView(), { type: "disconnected", reason: "server went away" });
    expect(s.status).toBe("error");
    expect(s.error).toBe("server went away");
  });
});
