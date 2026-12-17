import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  builtinDraft,
  CalloutRouter,
  DIRECTOR_LANE,
  FakeCalloutModel,
  FileShotStore,
  gamePath,
  imageInfo,
  imageKind,
  OwnershipMemory,
  routeCallout,
  thingName,
} from "../src/index.ts";
import { JPEG, partyBoard, req, setup } from "./helpers.ts";

test("route: a live claim on the scene, a remembered claim, an earlier call-out, else the Director", () => {
  const b = partyBoard();
  assert.deepEqual(routeCallout(b, { objectId: "enemy_3", scene: "res://kit/scenes/Enemy.tscn" }), { laneId: "enemies", ownerId: "m2", via: "claim", path: "kit/scenes/Enemy.tscn" });
  // The script matches when the scene does not.
  assert.equal(routeCallout(b, { objectId: "coin_12_5", scene: "res://kit/scenes/Coin.tscn", script: "res://kit/coin.gd" }).laneId, "world");
  const mem = new OwnershipMemory();
  mem.claimed("kit/scenes/", "world");
  mem.claimed("res://kit/scenes/Heart.tscn", "enemies");
  assert.deepEqual(routeCallout(b, { scene: "res://kit/scenes/Heart.tscn" }, mem), { laneId: "enemies", ownerId: "m2", via: "history", path: "kit/scenes/Heart.tscn" }, "longest remembered path wins");
  assert.equal(routeCallout(b, { scene: "kit/scenes/Door.tscn" }, mem).laneId, "world", "a folder claim covers its files");
  mem.routed("door_1", "enemies");
  assert.equal(routeCallout(b, { objectId: "door_1" }).via, "director");
  assert.equal(routeCallout(b, { objectId: "door_1" }, mem).via, "object");
  assert.deepEqual(routeCallout(b, { objectId: "mystery" }, mem), { ownerId: "director", via: "director" });
  // A remembered lane that is gone from the Board is ignored.
  const gone = new OwnershipMemory();
  gone.claimed("kit/x.gd", "nope");
  assert.equal(routeCallout(b, { script: "kit/x.gd" }, gone).via, "director");
});

test("paths and names", () => {
  assert.equal(gamePath("res://kit/./scenes//A.tscn"), "kit/scenes/A.tscn");
  assert.equal(gamePath("res://../secret"), undefined);
  assert.equal(gamePath(undefined), undefined);
  assert.equal(thingName("enemy_12"), "enemy");
  assert.equal(thingName("coin_12_5"), "coin");
  assert.equal(thingName(undefined, "BigSlime"), "big slime");
  assert.equal(thingName(""), "that");
  assert.equal(imageKind(Buffer.from([0xff, 0xd8, 0xff, 0])), "jpg");
  assert.equal(imageKind(Buffer.from("<svg>")), undefined);
});

test("built-in draft when there is no model, or the model's draft is bad", async () => {
  const d = builtinDraft({ text: "", chips: ["too-fast"], thing: "slime", laneName: "Enemies" });
  assert.equal(d.confirm, "Make the slime slower?");
  assert.ok(d.acceptance.some((a) => a.includes("slower")));
  const w = builtinDraft({ text: "it should glow", chips: [], thing: "coin", laneName: "World" });
  assert.equal(w.confirm, 'Change the coin: "it should glow"?');
  const h = setup({ model: new FakeCalloutModel(() => ({ confirm: "no question mark", title: "x", acceptance: ["y"] })) });
  const r = await h.router.submit("m3", req({ chips: ["too-big"], objectId: "coin_1_1", scene: "res://kit/scenes/Coin.tscn" }));
  assert.ok(r.ok);
  assert.equal(r.ok && r.callout.confirm, "Make the coin smaller?");
});

test("owned lane: Bo calls out Ana's slime; Bo confirms, Ana's buddy hears, the lane's agent fixes it, Fixed", async () => {
  const h = setup();
  const r = await h.router.submit("m3", req({ text: "way too fast", chips: ["too-fast"], objectId: "enemy_3", label: "enemy_3", scene: "res://kit/scenes/Enemy.tscn", pos: { x: 1, y: 2, z: 0 }, marker: { x: 0.4, y: 0.6 }, screenshot: JPEG }));
  assert.ok(r.ok);
  const c = r.ok ? r.callout : undefined!;
  assert.equal(c.status, "confirming");
  assert.equal(c.routedTo, "enemies");
  assert.equal(c.screenshotUrl, "http://localhost:2567/callout-shots/p1/co_test1.jpg");
  assert.ok(existsSync(join(h.dir, "shots", "co_test1.jpg")));
  assert.deepEqual(h.lines("m3"), ["Make the enemy slower?"], "the caller's buddy asks in one line");
  // The model saw the words, the lane and the screenshot.
  assert.equal(h.model.calls[0].laneName, "Enemies");
  assert.equal(h.model.calls[0].screenshot?.mediaType, "image/jpeg");
  assert.ok(h.router.wants("m3"));
  assert.equal(h.state().tasks.length, 2, "no task before the yes");

  await h.router.hear("m3", "yes");
  await h.router.settled();
  const task = h.state().tasks.find((t) => t.id === "t-co_test1")!;
  assert.equal(task.laneId, "enemies");
  assert.equal(task.agent, "lane:enemies");
  assert.deepEqual(task.acceptance, ["The enemy moves slower", "Nothing else changes"]);
  assert.equal(h.state().party.planApproved, true);
  assert.equal(h.jobs.length, 1);
  assert.equal(h.jobs[0].screenshotPath, join(h.dir, "shots", "co_test1.jpg"), "the agent gets the screenshot");
  assert.match(h.jobs[0].task, /enemy_3/);
  assert.equal(task.status, "done");
  assert.ok(h.lines("m2").some((l) => l.startsWith('Bo called out the enemy in your Enemies lane: "way too fast; too fast"')), h.lines("m2").join("|"));
  const bo = h.lines("m3");
  assert.match(bo[1], /^Got it: "Slow the enemy down"\. The Enemies lane's agent is on it/);
  assert.match(bo.at(-1)!, /^Fixed, take a look!/);
  const listed = h.router.list()[0];
  assert.equal(listed.status, "fixed");
  assert.equal(listed.taskId, "t-co_test1");
  assert.equal(listed.laneId, "enemies");
  assert.ok(!h.router.wants("m3"));
  assert.ok(h.state().status.some((s) => s.agent === "lane:enemies" && s.text.startsWith("Call-out from Bo")));
});

test("unowned lane: the Director holds 'world'; nobody else is told; the caller's buddy names the Director", async () => {
  const h = setup();
  await h.router.submit("m2", req({ chips: ["wrong-color"], objectId: "coin_12_5", scene: "res://kit/scenes/Coin.tscn", script: "res://kit/coin.gd" }));
  await h.router.hear("m2", "yep");
  await h.router.settled();
  const task = h.state().tasks.find((t) => t.id === "t-co_test1")!;
  assert.equal(task.laneId, "world");
  assert.match(h.lines("m2")[1], /The Director is on it/);
  assert.deepEqual(h.lines("m1"), [], "no friend owns the lane");
  assert.deepEqual(h.lines("m3"), []);
});

test("unknown object: goes to the Director's Call-outs lane (made once)", async () => {
  const h = setup();
  await h.router.submit("m1", req({ text: "this tree floats", pos: { x: 5, y: 0, z: 9 } }));
  await h.router.hear("m1", "yes");
  await h.router.submit("m1", req({ text: "the sky is too dark", objectId: "sky" }));
  await h.router.hear("m1", "ok");
  await h.router.settled();
  const lane = h.state().lanes.find((l) => l.id === DIRECTOR_LANE.id)!;
  assert.deepEqual(lane, { id: "callouts", name: "Call-outs", ownerId: "director" });
  assert.equal(h.state().tasks.filter((t) => t.laneId === "callouts").length, 2);
  assert.equal(h.router.list()[0].routedTo, "director");
  assert.ok(h.state().status.some((s) => s.agent === "director"));
});

test("no drops it, unclear asks again then drops; the next waiting call-out is asked after an answer", async () => {
  const h = setup();
  await h.router.submit("m2", req({ chips: ["broken"], objectId: "enemy_1", scene: "kit/scenes/Enemy.tscn" }));
  await h.router.submit("m2", req({ chips: ["too-big"], objectId: "coin_1_1" }));
  assert.deepEqual(h.lines("m2"), ["Make the enemy slower?"], "one question at a time");
  await h.router.hear("m2", "no");
  assert.equal(h.router.list()[0].status, "dropped");
  assert.equal(h.lines("m2").at(-1), "Make the coin slower?", "then the next one");
  await h.router.hear("m2", "hmm what do you mean?");
  await h.router.hear("m2", "dunno");
  assert.match(h.lines("m2").at(-1)!, /^Just yes or no/);
  await h.router.hear("m2", "later maybe");
  assert.equal(h.router.list()[1].status, "dropped");
  assert.equal(h.state().tasks.length, 2, "no task was made");
  await h.router.settled();
});

test("limits: unknown member, three waiting at most", async () => {
  const h = setup();
  const r = await h.router.submit("m9", req({ text: "x" }));
  assert.equal(r.ok, false);
  for (let i = 0; i < 3; i++) assert.ok((await h.router.submit("m3", req({ text: `x${i}` }))).ok);
  const r4 = await h.router.submit("m3", req({ text: "x4" }));
  assert.equal(r4.ok ? "" : r4.code, "too-many");
});

test("waitForWorld: Fixed only after the live world updates (T-20); a failed task says so", async () => {
  const h = setup({ waitForWorld: true });
  await h.router.submit("m3", req({ chips: ["too-fast"], objectId: "enemy_2", scene: "kit/scenes/Enemy.tscn" }));
  await h.router.hear("m3", "yes");
  await h.router.settled();
  assert.equal(h.router.list()[0].status, "open");
  assert.ok(!h.lines("m3").some((l) => l.startsWith("Fixed")));
  await h.router.worldUpdated();
  assert.equal(h.router.list()[0].status, "fixed");
  assert.match(h.lines("m3").at(-1)!, /^Fixed, take a look!/);

  const f = setup({ runOk: false });
  await f.router.submit("m3", req({ chips: ["broken"], objectId: "enemy_2", scene: "kit/scenes/Enemy.tscn" }));
  await f.router.hear("m3", "yes");
  await f.router.settled();
  assert.equal(f.router.list()[0].status, "failed");
  assert.equal(f.state().tasks.find((t) => t.id === "t-co_test1")?.status, "failed");
  assert.match(f.lines("m3").at(-1)!, /didn't pass its checks/);
});

test("a task waits on the Board while the plan is not approved; Board claims teach the router", async () => {
  const st = partyBoard();
  st.party.planApproved = false;
  const h = setup({ start: st });
  await h.router.onBoardEvents([{ type: "path-claimed", path: "kit/door.gd", laneId: "enemies", taskId: "P-01" }]);
  await h.router.submit("m1", req({ text: "door sticks", objectId: "door_4", script: "res://kit/door.gd" }));
  await h.router.hear("m1", "yes");
  await h.router.settled();
  const t = h.state().tasks.find((x) => x.id === "t-co_test1")!;
  assert.equal(t.laneId, "enemies", "remembered claim");
  assert.equal(t.status, "todo");
  assert.equal(h.jobs.length, 0);
  // Board events for its task update the call-out (the room sends them).
  await h.router.onBoardEvents([{ type: "task-status", taskId: t.id, status: "failed", previous: "doing" }]);
  assert.equal(h.router.list()[0].status, "failed");
  await h.router.onBoardEvents([{ type: "task-status", taskId: t.id, status: "todo", previous: "failed" }]);
  assert.equal(h.router.list()[0].status, "open");
});

test("call-outs and ownership survive a restart (file)", async () => {
  const h = setup();
  const file = join(h.dir, "callouts.json");
  const r1 = new CalloutRouter({ board: () => partyBoard(), act: () => ({ ok: false, error: { code: "invalid-input", message: "x" } }), say: () => {}, file, newId: () => "co_a" });
  await r1.submit("m2", req({ text: "x", objectId: "enemy_1" }));
  await r1.onBoardEvents([{ type: "path-claimed", path: "kit/a.gd", laneId: "world", taskId: "P-02" }]);
  const r2 = new CalloutRouter({ board: () => partyBoard(), act: () => ({ ok: false, error: { code: "invalid-input", message: "x" } }), say: () => {}, file });
  assert.equal(r2.list()[0].id, "co_a");
  assert.ok(r2.wants("m2"));
  assert.equal(r2.memory.paths.get("kit/a.gd"), "world");
  assert.ok(JSON.parse(readFileSync(file, "utf8")).version === 1);
});

test("screenshots: only JPEG or PNG bytes, at most 1 MB", () => {
  const h = setup();
  const s = new FileShotStore(join(h.dir, "s"), "http://x/");
  assert.equal(s.save("co_1", JPEG).url, "http://x/co_1.jpg");
  assert.throws(() => s.save("co_2", "data:image/png;base64,PHN2Zz48L3N2Zz4="), /not a JPEG or PNG/);
  assert.throws(() => s.save("../x", JPEG), /bad call-out id/);
  assert.throws(() => s.save("co_3", "data:text/html;base64,AA=="), /data URL/);
});

/** A data URL from raw bytes (any kind claimed). */
function dataUrl(kind: "jpeg" | "png", bytes: number[] | Buffer): string {
  return `data:image/${kind};base64,${Buffer.from(bytes).toString("base64")}`;
}
const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** A PNG's signature and IHDR chunk header for w x h (no CRC check needed to read it). */
function pngHead(w: number, h: number, depth = 8, color = 2): Buffer {
  const b = Buffer.alloc(33);
  Buffer.from(PNG_SIG).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write("IHDR", 12, "latin1");
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  b[24] = depth;
  b[25] = color;
  return b;
}

test("screenshot headers: the size is decoded from a real PNG or JPEG header, anything else is refused", () => {
  const jpeg = Buffer.from(JPEG.split(",")[1], "base64");
  assert.deepEqual(imageInfo(jpeg), { kind: "jpg", width: 1, height: 1 });
  assert.deepEqual(imageInfo(pngHead(640, 360)), { kind: "png", width: 640, height: 360 });
  // Magic bytes alone are not enough.
  assert.equal(imageInfo(Buffer.from(PNG_SIG.concat([0, 0, 0, 0]))), undefined, "PNG signature with no IHDR");
  assert.equal(imageInfo(pngHead(0, 10)), undefined, "zero width");
  assert.equal(imageInfo(pngHead(10, 10, 7)), undefined, "bad bit depth");
  assert.equal(imageInfo(pngHead(100_000, 10)), undefined, "absurd size");
  assert.equal(imageInfo(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46])), undefined, "JPEG start with no frame header");
  assert.equal(imageInfo(jpeg.subarray(0, 40)), undefined, "a cut-off JPEG");
  assert.equal(imageInfo(Buffer.from("<svg></svg>")), undefined);
  assert.equal(imageInfo(Buffer.alloc(0)), undefined);
});

test("a call-out whose screenshot is not a real image is refused, not accepted without it", async () => {
  for (const bad of [
    "data:image/png;base64,PHN2Zz48L3N2Zz4=", // an SVG claiming to be a PNG
    dataUrl("jpeg", [0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00]), // JPEG magic, no frame
    dataUrl("png", PNG_SIG.concat([1, 2, 3, 4, 5, 6, 7, 8])), // PNG magic, junk after
  ]) {
    const h = setup();
    const r = await h.router.submit("m3", req({ chips: ["too-fast"], objectId: "enemy_3", screenshot: bad }));
    assert.equal(r.ok, false);
    assert.equal(!r.ok && r.code, "bad-screenshot");
    assert.match(!r.ok ? r.note : "", /not a real (JPEG or PNG|PNG or JPEG) image/);
    assert.deepEqual(h.router.list(), [], "nothing was recorded");
    assert.equal(h.model.calls.length, 0, "no model call is spent on it");
    assert.equal(existsSync(join(h.dir, "shots")), false, "no file was written");
  }
  // A real PNG header with the right size is fine.
  const h = setup();
  const ok = await h.router.submit("m3", req({ chips: ["too-fast"], objectId: "enemy_3", screenshot: dataUrl("png", pngHead(4, 4)) }));
  assert.ok(ok.ok);
  assert.match(ok.ok ? (ok.callout.screenshotUrl ?? "") : "", /\.png$/);
});

test("ready() false holds the task on the Board until kick()", async () => {
  let ready = false;
  const h = setup({ ready: () => ready });
  await h.router.submit("m3", req({ chips: ["too-fast"], objectId: "enemy_2", scene: "kit/scenes/Enemy.tscn" }));
  await h.router.hear("m3", "yes");
  await h.router.settled();
  assert.equal(h.jobs.length, 0);
  assert.equal(h.state().tasks.find((t) => t.id === "t-co_test1")?.status, "todo");
  ready = true;
  h.router.kick();
  h.router.kick(); // twice: still one run
  await h.router.settled();
  assert.equal(h.jobs.length, 1);
  assert.equal(h.router.list()[0].status, "fixed");
});

test("review fixes: a slow model falls back; a caller who leaves drops their unconfirmed call-outs; a line with nothing waiting is not swallowed", async () => {
  const never = new Promise<never>(() => undefined);
  const h = setup({
    model: new FakeCalloutModel(() => never as never),
    consent: { classify: () => never },
    modelTimeoutMs: 30,
  });
  const r = await h.router.submit("m3", req({ chips: ["too-big"], objectId: "coin_1_1", scene: "res://kit/scenes/Coin.tscn" }));
  assert.ok(r.ok);
  assert.equal(r.ok && r.callout.confirm, "Make the coin smaller?", "built-in wording after the timeout");
  // An unclear answer goes to the (stuck) consent reader: unsure after the timeout, so it asks again.
  assert.equal(await h.router.hear("m3", "sure i guess"), true);
  assert.match(h.lines("m3").at(-1)!, /^Just yes or no/);
  // Ana's line with nothing waiting: hear() says so, the buddy gets it.
  assert.equal(await h.router.hear("m3", "yes"), true);
  assert.equal(await h.router.hear("m3", "also, nice game"), false);
  // Bo leaves while being asked.
  await h.router.submit("m2", req({ text: "the sky is wrong", objectId: "sky" }));
  assert.equal(h.router.list().at(-1)!.status, "confirming");
  await h.router.onBoardEvents([{ type: "member-left", memberId: "m2", lanesToDirector: [] }]);
  assert.equal(h.router.list().at(-1)!.status, "dropped");
  assert.equal(h.router.wants("m2"), false);
  await h.router.settled();
});

test("T-20b: Fixed only for the tasks in the version that went live; a reload before the task is done counts; a failed reload says it's still being worked on", async () => {
  // Two call-outs, both merged; the world reloads only the first one's version.
  const h = setup({ waitForWorld: true });
  await h.router.submit("m3", req({ chips: ["too-fast"], objectId: "enemy_2", scene: "kit/scenes/Enemy.tscn" }));
  await h.router.hear("m3", "yes");
  await h.router.submit("m1", req({ chips: ["too-big"], objectId: "coin_1", scene: "kit/scenes/Coin.tscn" }));
  await h.router.hear("m1", "yes");
  await h.router.settled();
  const [a, b] = h.router.list();
  assert.equal(a!.status, "open");
  assert.equal(b!.status, "open");
  await h.router.worldUpdated([a!.taskId!]);
  assert.equal(h.router.list()[0]!.status, "fixed");
  assert.equal(h.router.list()[1]!.status, "open", "the other fix is not in that version");
  assert.ok(!h.lines("m1").some((l) => l.startsWith("Fixed")));
  await h.router.worldUpdated([b!.taskId!]);
  assert.match(h.lines("m1").at(-1)!, /^Fixed, take a look!/);

  // The app reloads the world inside the run, before the router marks the task done.
  let router: CalloutRouter | undefined;
  const r = setup({
    waitForWorld: true,
    run: async (job) => {
      await router!.worldUpdated([job.taskId]);
      return { ok: true };
    },
  });
  router = r.router;
  await r.router.submit("m3", req({ chips: ["too-fast"], objectId: "enemy_2", scene: "kit/scenes/Enemy.tscn" }));
  await r.router.hear("m3", "yes");
  await r.router.settled();
  assert.equal(r.router.list()[0]!.status, "fixed");
  assert.match(r.lines("m3").at(-1)!, /^Fixed, take a look!/);

  // The fix passed its gates but the reload failed: not fixed, and the buddy says so.
  const f = setup({ waitForWorld: true, run: async () => ({ ok: false, liveFailed: "script kit/enemy.gd does not load" }) });
  await f.router.submit("m3", req({ chips: ["broken"], objectId: "enemy_2", scene: "kit/scenes/Enemy.tscn" }));
  await f.router.hear("m3", "yes");
  await f.router.settled();
  assert.equal(f.router.list()[0]!.status, "failed");
  assert.ok(!f.lines("m3").some((l) => l.startsWith("Fixed")));
  assert.match(f.lines("m3").at(-1)!, /couldn't go live in the world yet \(script kit\/enemy\.gd does not load\)\. It's still being worked on\./);
});

test("T-26 parallelLanes: different lanes' fixes run at the same time, one lane's run one at a time", async () => {
  for (const parallel of [true, false]) {
    const spans: { lane: string; start: number; end: number }[] = [];
    const h = setup({
      parallelLanes: parallel,
      run: async (job) => {
        const start = Date.now();
        await new Promise((r) => setTimeout(r, 80));
        spans.push({ lane: job.laneId, start, end: Date.now() });
        return { ok: true };
      },
    });
    await h.router.submit("m3", req({ chips: ["too-fast"], objectId: "enemy_2", scene: "res://kit/scenes/Enemy.tscn" }));
    await h.router.hear("m3", "yes");
    await h.router.submit("m1", req({ chips: ["too-big"], objectId: "coin_1_1", scene: "res://kit/scenes/Coin.tscn", script: "res://kit/coin.gd" }));
    await h.router.hear("m1", "yes");
    await h.router.submit("m2", req({ chips: ["too-fast"], objectId: "enemy_3", scene: "res://kit/scenes/Enemy.tscn" }));
    await h.router.hear("m2", "yes");
    await h.router.settled();
    assert.equal(spans.length, 3, `${parallel}: every fix ran (${JSON.stringify(spans)})`);
    assert.ok(h.router.list().every((c) => c.status === "fixed"), `${parallel}: ${JSON.stringify(h.router.list().map((c) => c.status))}`);
    const overlap = (a: (typeof spans)[0], b: (typeof spans)[0]) => a.start < b.end && b.start < a.end;
    const enemies = spans.filter((s) => s.lane === "enemies");
    const world = spans.find((s) => s.lane === "world")!;
    assert.equal(enemies.length, 2);
    assert.equal(overlap(enemies[0]!, enemies[1]!), false, `${parallel}: one lane runs one fix at a time`);
    assert.equal(enemies.some((e) => overlap(e, world)), parallel, `${parallel}: lanes overlap only with parallelLanes`);
  }
});
