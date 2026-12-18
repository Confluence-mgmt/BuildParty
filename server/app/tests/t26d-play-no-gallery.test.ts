// T-26d: the /play and /worlds sandbox checks of t26d-build-origin.test.ts on a server without a
// gallery (its own process: one party server per process).
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import { test } from "node:test";

test("party builds are sandboxed on a server without a gallery too", () => {
  const r = spawnSync(process.execPath, ["--import", "tsx", "--test", "--test-reporter=tap", "--test-name-pattern=sandboxed, with or", "tests/t26d-build-origin.test.ts"], {
    cwd: new URL("..", import.meta.url).pathname,
    env: { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== "NODE_TEST_CONTEXT")), BP_T26D_NO_GALLERY: "1" },
    encoding: "utf8",
    timeout: 120_000,
  });
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`.slice(-4000));
  assert.match(r.stdout, /# pass [1-9]/);
});
