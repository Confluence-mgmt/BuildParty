// UI-4: the ready-check on the realize session, in every party mode, plus
// "Send back with a note". Members tap "I'm in" (Board setReady); the host
// (or the leader) locks it in with lock(), which runs the same approval path
// as approve(): the Board's approvePlan, plan.json, then the harness queue.
import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { allVote, assertEnd, FRIENDS, newSession, TestLink } from "./helpers.ts";

async function atApproval(mode: "everyone" | "leader" | "inspire" = "everyone", leaderId?: string) {
  const link = new TestLink(FRIENDS, mode, leaderId);
  const session = newSession(link);
  await session.s.start();
  await allVote(session.s, link, "ok");
  assert.equal(session.s.stage, "approval");
  return { link, ...session };
}

const ready = (link: TestLink, memberId: string, on = true) => link.must("setReady", { memberId, ready: on });

describe("ready-check (UI-4)", () => {
  it("everyone mode: I'm in never approves alone; the host locks once everyone is in", async () => {
    const { link, s, gameDir, runner } = await atApproval();
    const early = await s.lockPlan("m1");
    assert.equal(early.ok, false);
    assert.match(early.note ?? "", /Waiting for .*Ana.*Raj/);
    ready(link, "m2");
    ready(link, "m3");
    ready(link, "m1");
    assert.equal(link.state.party.planApproved, false, "everyone in is not a lock by itself");
    assert.equal(runner.calls.length, 0);
    const friend = await s.lockPlan("m2");
    assert.equal(friend.ok, false, "a friend cannot lock it in");
    assert.match(friend.note ?? "", /host/);
    assert.equal((await s.lockPlan("m1")).ok, true);
    const plan = assertEnd(link, s, gameDir);
    assert.equal(plan.revision, 1);
    assert.ok(s.events.some((e) => e.type === "plan-approved" && e.by === "m1"));
  });

  it("everyone mode: a dropped friend does not hold up the lock", async () => {
    const { link, s, gameDir } = await atApproval();
    ready(link, "m2");
    link.must("setConnected", { memberId: "m3", connected: false });
    assert.equal((await s.lockPlan("m1")).ok, true);
    assertEnd(link, s, gameDir);
  });

  it("leader mode: the leader locks it in at any time; the host may too", async () => {
    for (const who of ["m3", "m1"]) {
      const { link, s, gameDir } = await atApproval("leader", "m3");
      const r = await s.lockPlan(who);
      assert.equal(r.ok, true, `${who} locks`);
      assertEnd(link, s, gameDir);
    }
    const { s } = await atApproval("leader", "m3");
    assert.equal((await s.lockPlan("m2")).ok, false, "a friend who is not the leader cannot");
  });

  it("inspire mode: the host locks it in at any time; nobody else", async () => {
    const { link, s, gameDir } = await atApproval("inspire");
    assert.equal((await s.lockPlan("m2")).ok, false);
    assert.equal((await s.lockPlan("m1")).ok, true);
    assertEnd(link, s, gameDir);
  });

  it("send back with a note: the Producer revises, the ready-check starts over, then the host locks the revision", async () => {
    const { link, s, gameDir } = await atApproval();
    ready(link, "m2");
    ready(link, "m3");
    // A friend's note goes to the host and takes their own tick back.
    const worry = await s.reject("m3", "more caves please");
    assert.equal(worry.ok, true);
    assert.deepEqual(link.state.party.ready, ["m2"], "the friend with a worry is no longer in");
    assert.equal(s.stage, "approval");
    // The host's note carries: a new revision, nobody is in any more.
    assert.equal((await s.reject("m1", "make it two lanes")).ok, true);
    assert.equal(s.stage, "approval");
    assert.equal(s.plan?.revision, 2);
    assert.deepEqual(link.state.party.ready ?? [], []);
    assert.equal((await s.lockPlan("m1")).ok, false, "the revision needs everyone in again");
    for (const m of ["m2", "m3"]) ready(link, m);
    assert.equal((await s.lockPlan("m1")).ok, true);
    assert.equal(assertEnd(link, s, gameDir).revision, 2);
  });

  it("lock outside the approval stage is refused", async () => {
    const link = new TestLink(FRIENDS, "inspire");
    const { s } = newSession(link);
    const r = await s.lockPlan("m1");
    assert.equal(r.ok, false);
    assert.match(r.note ?? "", /no plan/i);
  });
});
