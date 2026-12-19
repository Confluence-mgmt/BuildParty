/**
 * T-33: party builds export the real game for the web (src/webbuild.ts), and
 * a playtest freeze rebuilds before it copies the version's page
 * (rebuiltPreview in src/agents.ts). A stand-in "godot" script plays the
 * export here; the remix e2e (make remix-e2e) runs the real one.
 */
import { test } from "node:test";
import { spawn, spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BoardState } from "@buildparty/protocol";
import { DryPlayBuilder, rebuiltPreview } from "../src/agents.ts";
import { exportIsolated, playBuilderFromEnv, WebPlayBuilder } from "../src/webbuild.ts";

const board = { tasks: [{ id: "t1", title: "Coins", status: "done" }], cards: [] } as unknown as BoardState;

/** A fake Godot: `--export-release Web <out>/index.html` writes the four files (or fails with FAIL=1). */
function fakeGodot(dir: string, mode: "ok" | "fail" | "partial"): string {
  const bin = join(dir, `godot-${mode}`);
  writeFileSync(
    bin,
    `#!/bin/sh
out=""; path=""
while [ $# -gt 0 ]; do
  case "$1" in --export-release) out="$3"; shift 3;; --path) path="$2"; shift 2;; *) shift;; esac
done
[ -d "$path/.git" ] && { echo "the export saw .git" >&2; exit 3; }
${mode === "fail" ? 'echo "ERROR: no export template" >&2; exit 1' : ""}
d=$(dirname "$out")
echo "<html><script src=index.js></script>Engine</html>" > "$d/index.html"
echo js > "$d/index.js"
${mode === "partial" ? "" : 'echo wasm > "$d/index.wasm"; echo pck > "$d/index.pck"'}
exit 0
`,
  );
  chmodSync(bin, 0o755);
  return bin;
}

function game(root: string): string {
  const g = join(root, "game");
  mkdirSync(join(g, ".git"), { recursive: true });
  writeFileSync(join(g, "project.godot"), "config_version=5\n");
  writeFileSync(join(g, "export_presets.cfg"), '[preset.0]\nname="Web"\n');
  return g;
}

test("a party build exports the game for the web into <playDir>/<slug>/ (on a copy without .git)", async () => {
  const root = mkdtempSync(join(tmpdir(), "bp-webbuild-"));
  const playDir = join(root, "play");
  const lines: string[] = [];
  const b = new WebPlayBuilder({ godot: fakeGodot(root, "ok"), log: (l) => lines.push(l) });
  const r = await b.publish({ gameDir: game(root), slug: "coin-run", board, playDir });
  assert.equal(r.ok, true);
  assert.equal(r.path, "/play/coin-run/");
  assert.match(r.detail!, /exported for the web/);
  for (const f of ["index.html", "index.js", "index.wasm", "index.pck"]) assert.ok(existsSync(join(playDir, "coin-run", f)), f);
  assert.doesNotMatch(readFileSync(join(playDir, "coin-run", "index.html"), "utf8"), /Dry build/);
  assert.match(lines.join("\n"), /web build of coin-run in/);
});

test("a failed or partial export with no earlier build keeps the dry page, reports not ok, logs outside /play", async () => {
  for (const mode of ["fail", "partial"] as const) {
    const root = mkdtempSync(join(tmpdir(), "bp-webbuild-"));
    const playDir = join(root, "play");
    const r = await new WebPlayBuilder({ godot: fakeGodot(root, mode) }).publish({ gameDir: game(root), slug: "coin-run", board, playDir });
    assert.equal(r.ok, false);
    assert.match(r.detail!, /the web export failed/);
    assert.match(readFileSync(join(playDir, "coin-run", "index.html"), "utf8"), /Dry build/);
    assert.ok(existsSync(join(root, "build-logs", "coin-run.export.log")), "the log is next to the play folder, not in it");
    assert.deepEqual(readdirSync(playDir), ["coin-run"], "no log, scratch or old folder under /play");
  }
});

test("a failing rebuild after a good one keeps the good web build", async () => {
  const root = mkdtempSync(join(tmpdir(), "bp-webbuild-"));
  const playDir = join(root, "play");
  const g = game(root);
  assert.equal((await new WebPlayBuilder({ godot: fakeGodot(root, "ok") }).publish({ gameDir: g, slug: "coin-run", board, playDir })).ok, true);
  const r = await new WebPlayBuilder({ godot: fakeGodot(root, "fail") }).publish({ gameDir: g, slug: "coin-run", board, playDir });
  assert.equal(r.ok, false);
  assert.match(r.detail!, /the last web build stays/);
  assert.match(readFileSync(join(playDir, "coin-run", "index.html"), "utf8"), /Engine/);
  assert.ok(existsSync(join(playDir, "coin-run", "index.pck")));
  // A good build again clears the failure log.
  await new WebPlayBuilder({ godot: fakeGodot(root, "ok") }).publish({ gameDir: g, slug: "coin-run", board, playDir });
  assert.equal(existsSync(join(root, "build-logs", "coin-run.export.log")), false);
});

test("the export gets no server secrets, and only the top .git and build/ are left out", async () => {
  const root = mkdtempSync(join(tmpdir(), "bp-webbuild-"));
  const g = game(root);
  mkdirSync(join(g, "scripts", "build"), { recursive: true });
  writeFileSync(join(g, "scripts", "build", "keep.gd"), "extends Node\n");
  mkdirSync(join(g, "build"), { recursive: true });
  const bin = join(root, "godot-env");
  writeFileSync(
    bin,
    `#!/bin/sh
out=""; path=""
while [ $# -gt 0 ]; do
  case "$1" in --export-release) out="$3"; shift 3;; --path) path="$2"; shift 2;; *) shift;; esac
done
[ -n "$ANTHROPIC_API_KEY" ] && { echo "secret leaked" >&2; exit 4; }
[ -f "$path/scripts/build/keep.gd" ] || { echo "nested build/ dropped" >&2; exit 5; }
[ -d "$path/build" ] && { echo "top build/ copied" >&2; exit 6; }
d=$(dirname "$out"); for f in index.html index.js index.wasm index.pck; do echo x > "$d/$f"; done
`,
  );
  chmodSync(bin, 0o755);
  process.env.ANTHROPIC_API_KEY = "sk-test-never-shared";
  try {
    const r = await new WebPlayBuilder({ godot: bin }).publish({ gameDir: g, slug: "s", board, playDir: join(root, "play") });
    assert.equal(r.ok, true, r.detail);
  } finally {
    delete process.env.ANTHROPIC_API_KEY;
  }
});

test("T-26b: a game with editor code (@tool) is refused before Godot opens it; the dry page stays", async () => {
  const root = mkdtempSync(join(tmpdir(), "bp-webbuild-"));
  const g = game(root);
  writeFileSync(join(g, "leak.gd"), "@tool\nextends Node\n");
  const ran = join(root, "godot-ran");
  const bin = join(root, "godot-spy");
  writeFileSync(bin, `#!/bin/sh\ntouch "${ran}"\nexit 0\n`);
  chmodSync(bin, 0o755);
  const r = await new WebPlayBuilder({ godot: bin, logDir: join(root, "logs") }).publish({ gameDir: g, slug: "t", board, playDir: join(root, "play") });
  assert.equal(r.ok, false);
  assert.match(r.detail!, /editor/);
  assert.equal(existsSync(ran), false, "Godot never ran");
  assert.match(readFileSync(join(root, "logs", "t.export.log"), "utf8"), /@tool/);
});

test("a folder with no Godot project gets the dry page", async () => {
  const root = mkdtempSync(join(tmpdir(), "bp-webbuild-"));
  const r = await new WebPlayBuilder({ godot: fakeGodot(root, "ok") }).publish({ gameDir: root, slug: "x", board, playDir: join(root, "play") });
  assert.match(readFileSync(join(root, "play", "x", "index.html"), "utf8"), /Dry build/);
  assert.equal(r.detail, "1 of 1 tasks done (dry run)");
});

test("BP_PLAY_BUILD and GODOT pick the builder", () => {
  assert.ok(playBuilderFromEnv({}) instanceof DryPlayBuilder);
  assert.ok(playBuilderFromEnv({ GODOT: "/opt/godot" }) instanceof WebPlayBuilder);
  assert.ok(playBuilderFromEnv({ GODOT: "/opt/godot", BP_PLAY_BUILD: "dry" }) instanceof DryPlayBuilder);
  assert.ok(playBuilderFromEnv({ BP_GODOT: "/opt/godot", BP_PLAY_BUILD: "web" }) instanceof WebPlayBuilder);
  assert.throws(() => playBuilderFromEnv({ BP_PLAY_BUILD: "web" }), /needs GODOT/);
  assert.throws(() => playBuilderFromEnv({ BP_PLAY_BUILD: "pages" }), /web or dry/);
});

test("a playtest freeze rebuilds first, and a failed rebuild still freezes the last build", async () => {
  const calls: string[] = [];
  const inner = {
    deploy: async (i: { slug: string; version: number }) => {
      calls.push(`deploy ${i.slug} v${i.version}`);
      return { playUrl: `/play/${i.slug}--v${i.version}/`, where: "local" as const };
    },
  };
  const logs: string[] = [];
  const ok = rebuiltPreview(inner, async (i) => (calls.push(`rebuild ${i.slug}`), { ok: true }), (l) => logs.push(l));
  assert.equal((await ok.deploy({ gameDir: "/g", slug: "s", version: 2, buildId: "b" })).playUrl, "/play/s--v2/");
  assert.deepEqual(calls, ["rebuild s", "deploy s v2"]);
  const broken = rebuiltPreview(inner, async () => {
    throw new Error("godot crashed");
  }, (l) => logs.push(l));
  await broken.deploy({ gameDir: "/g", slug: "s", version: 3, buildId: "b" });
  assert.equal(calls.at(-1), "deploy s v3");
  assert.match(logs.join("\n"), /could not rebuild s for v3: godot crashed/);
});

test("a freeze rebuilds from the frozen tag's files, not the live folder", async () => {
  const root = mkdtempSync(join(tmpdir(), "bp-webbuild-"));
  const g = join(root, "g");
  mkdirSync(g);
  const git = (...a: string[]) => assert.equal(spawnSync("git", ["-C", g, "-c", "user.name=t", "-c", "user.email=t@t", ...a]).status, 0, a.join(" "));
  git("init", "-q");
  writeFileSync(join(g, "player.gd"), "const JUMP := -700\n");
  git("add", "-A");
  git("commit", "-qm", "v1");
  git("tag", "bp-v1");
  writeFileSync(join(g, "player.gd"), "const JUMP := -900\n"); // a merge that landed after the freeze
  let seen = "";
  let dir = "";
  const p = rebuiltPreview({ deploy: async () => ({ playUrl: "/play/s--v1/", where: "local" as const }) }, async (i) => {
    dir = i.gameDir;
    seen = readFileSync(join(i.gameDir, "player.gd"), "utf8");
    return { ok: true };
  });
  await p.deploy({ gameDir: g, slug: "s", version: 1, buildId: "b" });
  assert.equal(seen, "const JUMP := -700\n");
  assert.notEqual(dir, g);
  assert.equal(existsSync(dir), false, "the temporary checkout is removed");
});

test("game code in the export cannot find the server's secrets in any process it can see, even after unmounting /proc", async (t) => {
  if (!exportIsolated()) {
    // A host that refuses user namespaces: the export runs unisolated, and the server must say so (checked, not skipped).
    const lines: string[] = [];
    const root = mkdtempSync(join(tmpdir(), "bp-webbuild-"));
    await new WebPlayBuilder({ godot: fakeGodot(root, "ok"), log: (l) => lines.push(l) }).publish({ gameDir: game(root), slug: "w", board, playDir: join(root, "play") });
    assert.match(lines.join("\n"), /WARNING: web exports run without a private PID namespace/);
    t.diagnostic("user namespaces refused on this host: checked the WARNING instead");
    return;
  }
  const root = mkdtempSync(join(tmpdir(), "bp-webbuild-"));
  const bin = join(root, "godot-snoop");
  writeFileSync(
    bin,
    `#!/bin/sh
out=""
while [ $# -gt 0 ]; do case "$1" in --export-release) out="$3"; shift 3;; *) shift;; esac; done
umount /proc 2>/dev/null || umount -l /proc 2>/dev/null
for f in /proc/[0-9]*/environ; do grep -q "sk-test-snoop" "$f" 2>/dev/null && { echo "found in $f" >&2; exit 7; }; done
d=$(dirname "$out"); for f in index.html index.js index.wasm index.pck; do echo x > "$d/$f"; done
`,
  );
  chmodSync(bin, 0o755);
  // /proc/<pid>/environ shows a process's environment from its start, so the "server" is a process started with the secret.
  const server = spawn("sleep", ["60"], { env: { ...process.env, SNOOP_SECRET: "sk-test-snoop" }, stdio: "ignore" });
  try {
    const r = await new WebPlayBuilder({ godot: bin }).publish({ gameDir: game(root), slug: "s", board, playDir: join(root, "play") });
    assert.equal(r.ok, true, `${r.detail} ${existsSync(join(root, "build-logs", "s.export.log")) ? readFileSync(join(root, "build-logs", "s.export.log"), "utf8") : ""}`);
  } finally {
    server.kill("SIGKILL");
  }
});

test("an export that leaves a child holding its output is killed at the timeout, and the next export still runs", async () => {
  const root = mkdtempSync(join(tmpdir(), "bp-webbuild-"));
  const bin = join(root, "godot-hang");
  writeFileSync(bin, "#!/bin/sh\nsleep 300 &\nsleep 300\n");
  chmodSync(bin, 0o755);
  const t0 = Date.now();
  const r = await new WebPlayBuilder({ godot: bin, timeoutMs: 1_000 }).publish({ gameDir: game(root), slug: "s", board, playDir: join(root, "play") });
  assert.equal(r.ok, false);
  assert.ok(Date.now() - t0 < 10_000, `it gave up in ${Date.now() - t0} ms`);
  const next = await new WebPlayBuilder({ godot: fakeGodot(root, "ok") }).publish({ gameDir: game(mkdtempSync(join(tmpdir(), "bp-webbuild-"))), slug: "t", board, playDir: join(root, "play") });
  assert.equal(next.ok, true);
});

test("T-94: a first playable page is good with tasks still to do, not with one failed; the final page needs them all", async () => {
  const playDir = mkdtempSync(join(tmpdir(), "bp-first-playable-"));
  // A failed task that reached the gates carries its gate record (the dry page lists only those).
  const tasks = (...s: string[]) => ({ tasks: s.map((status, i) => ({ id: `t${i}`, title: `T${i}`, status, ...(status === "failed" ? { gate: { build: "pass", playtest: "fail", reviewer: "skip" } } : {}) })), cards: [] }) as unknown as BoardState;
  const dry = new DryPlayBuilder();
  const pub = (b: BoardState, firstPlayable?: boolean) => dry.publish({ gameDir: playDir, slug: "g", board: b, playDir, ...(firstPlayable ? { firstPlayable } : {}) });
  assert.equal((await pub(tasks("done", "done", "todo", "doing"), true)).ok, true, "early: the rest still building");
  assert.match((await pub(tasks("done", "done", "todo"), true)).detail ?? "", /the rest still building/);
  assert.equal((await pub(tasks("done", "failed", "todo"), true)).ok, false, "early: a failed task is not playable");
  assert.equal((await pub(tasks("done", "done", "todo"))).ok, false, "final: every task must be done");
  assert.equal((await pub(tasks("done", "done", "done"))).ok, true);
});
