// T-20b (review round 1), no Godot: a reload that fails puts back only the
// change's own files, never another change merged into the folder meanwhile;
// onReloading and onSettled pair up.
import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { LiveReload } from "../src/index.ts";
import { writeJsonAtomic } from "../src/control.ts";

const root = mkdtempSync(join(tmpdir(), "bp-lr-revert-"));
after(() => rmSync(root, { recursive: true, force: true }));

function tree(dir: string, files: Record<string, string>): void {
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, f)), { recursive: true });
    writeFileSync(join(dir, f), text);
  }
}

test("a failed reload reverts only the change's own files; another lane's merge in the folder stays", async () => {
  const base = join(root, "base");
  // An imported-looking game, so tracking it needs no Godot.
  tree(base, {
    "project.godot": "config_version=5\n",
    ".godot/global_script_class_cache.cfg": "list=[]\n",
    ".godot/imported/.keep": "",
    "scripts/a.gd": "extends Node\nconst A := 1\n",
    "scripts/b.gd": "extends Node\nconst B := 1\n",
  });
  let running = true;
  let duringBuild: (() => void) | undefined;
  const reloading: string[] = [];
  const settled: string[] = [];
  const lr = new LiveReload({
    godot: "/nonexistent/godot",
    workDir: join(root, "work"),
    patchDir: join(root, "patches"),
    patchUrl: (p, f) => `/patches/${p}/${f}`,
    host: { start: async () => ({ url: "", token: "t" }), status: () => (running ? ({ status: "running" } as never) : undefined) },
    onReloading: (_p, req) => {
      reloading.push(req.version);
      duringBuild?.();
    },
    onSettled: (_p, req) => settled.push(req.version),
  });
  await lr.track("p1", { gameSlug: "g", dir: base, version: "v1" });
  // The game server's side of the control folder: it refuses to snapshot.
  const dataDir = join(root, "data");
  lr.hook().args({ partyId: "p1", gameSlug: "g", version: "v1", dataDir } as never);
  const ctl = join(dataDir, "reload");
  const fake = setInterval(() => {
    try {
      const req = JSON.parse(readFileSync(join(ctl, "request.json"), "utf8"));
      writeJsonAtomic(join(ctl, `result-${req.seq}.json`), { seq: req.seq, ok: false, error: "no world state" });
    } catch {
      /* not yet */
    }
  }, 20);
  try {
    const game = join(root, "game");
    cpSync(base, game, { recursive: true });
    // Change A (this reload, restart path): project.godot. Change B (another lane, merged meanwhile): b.gd.
    writeFileSync(join(game, "project.godot"), "config_version=5\n[input]\njump={}\n");
    writeFileSync(join(game, "scripts/b.gd"), "extends Node\nconst B := 2\n");
    const r = await lr.apply({ partyId: "p1", gameDir: game, version: "v2", revertOnFailure: true, files: ["project.godot"] });
    assert.equal(r.ok, false);
    assert.equal(r.path, "restart");
    assert.equal(r.reverted, true);
    assert.equal(readFileSync(join(game, "project.godot"), "utf8"), "config_version=5\n", "change A taken back");
    assert.match(readFileSync(join(game, "scripts/b.gd"), "utf8"), /B := 2/, "change B stays for its own reload");
    assert.deepEqual(reloading, ["v2"]);
    assert.deepEqual(settled, ["v2"], "every reloading has its settled");

    // Without a file list, everything that differs from what is live goes back.
    writeFileSync(join(game, "project.godot"), "config_version=5\n[input]\nfire={}\n");
    const r2 = await lr.apply({ partyId: "p1", gameDir: game, version: "v3", revertOnFailure: true });
    assert.equal(r2.ok, false);
    assert.equal(r2.reverted, true);
    assert.equal(readFileSync(join(game, "project.godot"), "utf8"), "config_version=5\n");
    assert.match(readFileSync(join(game, "scripts/b.gd"), "utf8"), /B := 1/);
    assert.deepEqual(settled, ["v2", "v3"]);
    // A newer change writes the same file while this reload builds: it is not taken back.
    writeFileSync(join(game, "project.godot"), "config_version=5\n[input]\nduck={}\n");
    duringBuild = () => writeFileSync(join(game, "project.godot"), "config_version=5\n[input]\nduck={}\nslide={}\n");
    const r3 = await lr.apply({ partyId: "p1", gameDir: game, version: "v4", revertOnFailure: true, files: ["project.godot"] });
    assert.equal(r3.ok, false);
    assert.deepEqual(r3.keptNewer, ["project.godot"]);
    assert.match(readFileSync(join(game, "project.godot"), "utf8"), /slide=\{\}/, "the newer change stays");
    running = false;
  } finally {
    clearInterval(fake);
  }
});
