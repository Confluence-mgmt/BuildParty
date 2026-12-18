// T-26d (spot-check of PR 67/68, finding 3), in a real browser: a party's build, opened top-level
// like "Join world" does, runs with an opaque origin. Its script cannot read the app's localStorage
// (seat tokens), never sends the session cookie, cannot read the API with credentials, and cannot
// navigate the party tab that opened it. Its own uncredentialed fetches still work (CORS).
// Runs in `make remix-e2e` (this config's testDir); no Godot needed. The server is
// server/app/tests/build-sandbox/server.ts.
import { spawn, type ChildProcess } from "node:child_process";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";

const SERVER_DIR = join(import.meta.dirname, "../../../../server/app");
let child: ChildProcess;
let base = "";

test.beforeAll(async () => {
  child = spawn(process.execPath, ["--import", "tsx", "tests/build-sandbox/server.ts"], { cwd: SERVER_DIR, env: { ...process.env }, stdio: ["ignore", "pipe", "inherit"] });
  base = await new Promise<string>((ok, no) => {
    const t = setTimeout(() => no(new Error("the sandbox server did not start")), 60_000);
    child.stdout!.on("data", (d: Buffer) => {
      const m = /READY (\d+)/.exec(String(d));
      if (m) {
        clearTimeout(t);
        // localhost, not 127.0.0.1: the same site as the cookies below.
        ok(`http://localhost:${m[1]}`);
      }
    });
  });
});
test.afterAll(() => {
  child?.kill("SIGTERM");
});

for (const path of ["/play/probe-game/index.html", "/worlds/probe/index.html"]) {
  test(`a build at ${path} cannot reach the app's storage, session or tab`, async ({ context }) => {
    await context.addCookies([
      { name: "bp_session", value: "SESSION-T26D", url: base, httpOnly: true, sameSite: "Strict" },
      { name: "bp_device", value: "DEVICE-T26D", url: base, httpOnly: true, sameSite: "Lax" },
    ]);
    const party: Page = await context.newPage();
    await party.goto(`${base}/`);
    await party.evaluate(() => localStorage.setItem("buildparty.seat.p_victim", "HOST-TOKEN-T26D"));
    const cookiesSent: string[] = [];
    context.on("request", async (req) => {
      if (!req.url().startsWith(base) || req.url().endsWith("/index.html")) return;
      const h = await req.allHeaders().catch(() => ({}) as Record<string, string>);
      if (h.cookie) cookiesSent.push(`${req.url()}: ${h.cookie}`);
    });
    // Opened the way "Join world" does (window.open, so the world has an opener).
    const [build] = await Promise.all([context.waitForEvent("page"), party.evaluate((u) => void window.open(u, "_blank"), `${base}${path}`)]);
    await expect(build).toHaveTitle("done", { timeout: 30_000 });
    const r = await build.evaluate(() => (window as unknown as { __result: Record<string, string> }).__result);
    expect(r.origin, "an opaque origin").toBe("null");
    expect(r.locationOrigin, "location still names the app (call-outs target it)").toBe(new URL(base).origin);
    expect(r.storage, "no localStorage of the app").toMatch(/^blocked:/);
    expect(r.cookie, "no document.cookie").toMatch(/^blocked:|^$/);
    expect(r.credentialed, "the API cannot be read with credentials").toBe("blocked");
    expect(r.plain, "its own plain fetches work through CORS").toBe("read:200");
    expect(r.navigateOpener, "cannot navigate the party tab").not.toBe("navigated");
    await party.waitForTimeout(500);
    expect(new URL(party.url()).pathname, "the party tab stayed put").toBe("/");
    expect(cookiesSent, "the build's requests carry no app cookie").toEqual([]);
    // The app's own page still sees its storage (the test set it up right).
    expect(await party.evaluate(() => localStorage.getItem("buildparty.seat.p_victim"))).toBe("HOST-TOKEN-T26D");
  });
}
