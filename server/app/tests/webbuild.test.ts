/**
 * T-33: party builds export the real game for the web (src/webbuild.ts), and
 * a playtest freeze rebuilds before it copies the version's page
 * (rebuiltPreview in src/agents.ts). A stand-in "godot" script plays the
 * export here; the remix e2e (make remix-e2e) runs the real one.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BoardState } from "@buildparty/protocol";
import { DryPlayBuilder, rebuiltPreview } from "../src/agents.ts";
import { playBuilderFromEnv, WebPlayBuilder } from "../src/webbuild.ts";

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

test("a failed or partial export keeps the dry page and says so", async () => {
  for (const mode of ["fail", "partial"] as const) {
    const root = mkdtempSync(join(tmpdir(), "bp-webbuild-"));
    const playDir = join(root, "play");
    const r = await new WebPlayBuilder({ godot: fakeGodot(root, mode) }).publish({ gameDir: game(root), slug: "coin-run", board, playDir });
    assert.equal(r.ok, true, "the tasks still passed");
    assert.match(r.detail!, /the web export failed/);
    assert.match(readFileSync(join(playDir, "coin-run", "index.html"), "utf8"), /Dry build/);
    assert.ok(existsSync(join(playDir, "coin-run.export.log")));
  }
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
