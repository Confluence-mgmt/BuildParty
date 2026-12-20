// T-98: a timeout inside a worker that the party paused (SIGSTOP) must not count the paused time,
// must still enforce its own length, and must not stretch for a busy event loop.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const SRC = join(fileURLToPath(new URL("..", import.meta.url)), "src/pausable.ts");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const linux = { skip: process.platform !== "linux" };

/** A child that arms a `ms` timer (after an optional blocking stretch) and prints "fired" when it fires. */
function child(ms: number, o: { pausable: boolean; blockMs?: number }) {
  const block = o.blockMs ? `setTimeout(() => { const e = Date.now() + ${o.blockMs}; while (Date.now() < e); }, 300);` : "";
  const code = `import(${JSON.stringify(SRC)}).then(({ pausableTimeout }) => { pausableTimeout(() => { console.log("fired"); process.exit(0); }, ${ms}); ${block} console.log("armed"); });`;
  const env = { ...process.env, BP_PAUSABLE: o.pausable ? "1" : "" };
  const p = spawn(process.execPath, ["--import", "tsx", "-e", code], { stdio: ["ignore", "pipe", "inherit"], env });
  let out = "";
  const armed = new Promise<number>((res) => p.stdout.on("data", (d) => ((out += d), out.includes("armed") && res(Date.now()))));
  const done = new Promise<number>((res) => p.on("close", () => res(Date.now())));
  return { p, armed, done, out: () => out };
}

async function stopFor(c: ReturnType<typeof child>, afterMs: number, forMs: number): Promise<number> {
  await sleep(afterMs);
  c.p.kill("SIGSTOP");
  await sleep(forMs);
  const at = Date.now();
  c.p.kill("SIGCONT");
  return at;
}

test("off (no BP_PAUSABLE): a plain timeout, overdue at once after a stop", linux, async () => {
  const c = child(1500, { pausable: false });
  await c.armed;
  const resumed = await stopFor(c, 200, 3000);
  const end = await c.done;
  assert.ok(end - resumed < 800, `fired ${end - resumed} ms after resume`);
});

test("stopped before it is due: it still gets the rest of its running time", linux, async () => {
  const c = child(1500, { pausable: true });
  await c.armed;
  const resumed = await stopFor(c, 200, 3000);
  const end = await c.done;
  // ~1.3 s left (up to one 0.5 s beat more, since a stop is under-counted), never the whole stop on top.
  assert.ok(end - resumed >= 900 && end - resumed <= 2500, `fired ${end - resumed} ms after resume`);
});

test("falls due during the stop: it fires soon after resume, not a whole stop later", linux, async () => {
  const c = child(1500, { pausable: true });
  await c.armed;
  const resumed = await stopFor(c, 1300, 3000);
  const end = await c.done;
  assert.ok(end - resumed <= 1300, `fired ${end - resumed} ms after resume (about 0.2-0.7 s expected)`);
});

test("a busy event loop is not a stop: the timeout is not stretched", linux, async () => {
  const c = child(2000, { pausable: true, blockMs: 3000 });
  const armed = await c.armed;
  const end = await c.done;
  assert.ok(end - armed < 4500, `fired ${end - armed} ms after arming (the 3 s block ends at ~3.3 s)`);
});
