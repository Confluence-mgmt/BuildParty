/**
 * T-21 acceptance: a scripted call-out on a real kit object becomes a task in
 * the right lane with the screenshot attached. scripts/ci/callout_check.py
 * runs the kit (real Godot, rendered under Xvfb) and calls out one node; the
 * JSON it writes is what the web shell posts, so the router gets exactly that
 * (plus the caller's words), with mocked models.
 * Needs Godot: runs when GODOT is set (make callout-test).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import * as board from "@buildparty/board";
import { CalloutRequest, type BoardState } from "@buildparty/protocol";
import { ok, setup } from "../helpers.ts";

const ROOT = resolve(import.meta.dirname, "../../../../..");
const skip = process.env.GODOT ? false : "set GODOT (make callout-test) to run the real-Godot call-out";

function scripted(kit: string, bpId: string): Record<string, unknown> {
  const out = mkdtempSync(join(tmpdir(), `bp-callout-${kit}-`));
  execFileSync("python3", [join(ROOT, "scripts/ci/callout_check.py"), join(ROOT, "games/_kits", kit), bpId, out], { cwd: ROOT, stdio: "inherit", timeout: 300_000 });
  return JSON.parse(readFileSync(join(out, "callout.json"), "utf8"));
}

/** Lanes "world" (Ana) and "explore" (the Director); each holds the files a T-19 kit task touched. */
function kitBoard(): BoardState {
  let s = ok(board.createBoard({ partyId: "p1", host: { id: "m1", name: "Mike" }, budgetUsd: 20 }));
  s = ok(board.join(s, { id: "m2", name: "Ana" }));
  s = ok(board.join(s, { id: "m3", name: "Bo" }));
  s = ok(
    board.proposeTasks(s, {
      lanes: [
        { id: "world", name: "World" },
        { id: "explore", name: "Explore" },
      ],
      tasks: [
        { id: "P-01", laneId: "world", title: "Coins and blocks", acceptance: ["coins spin"], agent: "worker" },
        { id: "P-02", laneId: "explore", title: "Beacons", acceptance: ["beacons glow"], agent: "worker" },
      ],
    }),
  );
  s = ok(board.claimLane(s, { laneId: "world", memberId: "m2" }));
  s = ok(board.claimPath(s, { path: "kit/scenes/Coin.tscn", laneId: "world", taskId: "P-01" }));
  s = ok(board.claimPath(s, { path: "kit/beacon.gd", laneId: "explore", taskId: "P-02" }));
  return ok(board.approvePlan(s, { actorId: "m1" }));
}

for (const [kit, bpId, lane, said] of [
  ["platformer", "coin_5_7", "world", "this coin is way too big"],
  ["open-world", "beacon_0", "explore", "the beacon should be blue"],
] as const) {
  test(`${kit}: a scripted call-out on ${bpId} becomes a task in lane ${lane} with the screenshot`, { skip }, async () => {
    const shot = scripted(kit, bpId);
    const { type: _t, v: _v, game: _g, ...fromGame } = shot;
    const req = CalloutRequest.parse({ ...fromGame, text: said, chips: kit === "platformer" ? ["too-big"] : ["wrong-color"] });
    const h = setup({ start: kitBoard() });
    const r = await h.router.submit("m3", req);
    assert.ok(r.ok);
    assert.ok(h.router.wants("m3"), "Bo's buddy asks to confirm");
    await h.router.hear("m3", "yes");
    await h.router.settled();
    const c = h.router.list()[0];
    assert.equal(c.objectId, bpId);
    assert.equal(c.laneId, lane);
    const task = h.state().tasks.find((t) => t.id === c.taskId)!;
    assert.equal(task.laneId, lane, "the task is in the lane that holds the thing's file");
    assert.equal(task.agent, `lane:${lane}`);
    // The screenshot is attached: saved, linked from the call-out, handed to the lane's agent.
    const file = join(h.dir, "shots", `${c.id}.jpg`);
    assert.ok(existsSync(file) && statSync(file).size > 2000, "the screenshot is saved");
    assert.ok(c.screenshotUrl?.endsWith(`/${c.id}.jpg`));
    assert.equal(h.jobs[0]?.screenshotPath, file);
    assert.equal(h.model.calls[0].screenshot?.mediaType, "image/jpeg", "the model sees the screenshot");
    if (lane === "world") assert.ok(h.lines("m2").some((l) => l.startsWith("Bo called out the coin in your World lane")), "Ana's buddy hears");
  });
}
