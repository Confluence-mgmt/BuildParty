// T-98: a timeout inside a worker that the party paused (SIGSTOP) must not count the paused time.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const SRC = join(fileURLToPath(new URL("..", import.meta.url)), "src/pausable.ts");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Starts a child that arms a 1.5 s timer (pausable or plain), prints "fired" when it fires. */
function child(pausable: boolean) {
  const code = pausable
    ? `import(${JSON.stringify(SRC)}).then(({ pausableTimeout }) => { pausableTimeout(() => { console.log("fired"); process.exit(0); }, 1500); console.log("armed"); });`
    : `setTimeout(() => { console.log("fired"); process.exit(0); }, 1500); console.log("armed");`;
  const p = spawn(process.execPath, ["--import", "tsx", "-e", code], { stdio: ["ignore", "pipe", "inherit"] });
  let out = "";
  const armed = new Promise<void>((res) => p.stdout.on("data", (d) => ((out += d), out.includes("armed") && res())));
  const done = new Promise<number>((res) => p.on("close", () => res(Date.now())));
  return { p, armed, done, out: () => out };
}

for (const pausable of [false, true]) {
  test(`${pausable ? "pausableTimeout" : "plain setTimeout (control)"}: stopped 3 s right after arming`, { skip: process.platform !== "linux" }, async () => {
    const c = child(pausable);
    await c.armed;
    await sleep(200);
    c.p.kill("SIGSTOP");
    await sleep(3000);
    const resumedAt = Date.now();
    c.p.kill("SIGCONT");
    const end = await c.done;
    assert.match(c.out(), /fired/);
    if (pausable) assert.ok(end - resumedAt >= 900, `fired ${end - resumedAt} ms after resume: the pause was not counted`);
    else assert.ok(end - resumedAt < 900, `the control fires at once on resume (${end - resumedAt} ms)`);
  });
}
