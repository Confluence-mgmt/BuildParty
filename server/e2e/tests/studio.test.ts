// studio new with fake models and a fake kit copy: the whole pipeline order,
// budget, deadline and failure reports, with no API key and no Godot.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fakeDeps } from "../src/deps.ts";
import { main } from "../src/cli.ts";
import { checkKitSetup, freeSlug, REPO_ROOT, slugify, studioNew, type StudioDeps } from "../src/studio.ts";

/** A scratch repo root; the kit copy is games/smoke, normalize is the real script, export writes a stub. */
function scratch(opts: { exportFails?: boolean; kitFails?: boolean } = {}) {
  const root = mkdtempSync(join(tmpdir(), "bp-studio-"));
  mkdirSync(join(root, "games"));
  const calls: string[] = [];
  const sh: StudioDeps["sh"] = (cmd, args, cwd) => {
    assert.equal(cwd, root);
    calls.push(`${cmd} ${args.join(" ")}`);
    if (cmd === "bash") {
      if (opts.kitFails) return { ok: false, output: "fetch failed: 404" };
      const game = /(games\/[a-z0-9-]+)\/$/.exec(args[1])![1];
      cpSync(join(REPO_ROOT, "games/smoke"), join(root, game), { recursive: true });
      // A kit without a stretch mode, like most Summer templates.
      const p = join(root, game, "project.godot");
      writeFileSync(p, readFileSync(p, "utf8").replace(/^window\/stretch\/.*\n/gm, ""));
      return { ok: true, output: "copied" };
    }
    if (cmd === "python3") {
      const r = spawnSync("python3", [join(REPO_ROOT, args[0]), join(root, args[1])], { encoding: "utf8" });
      return { ok: r.status === 0, output: r.stdout + r.stderr };
    }
    if (cmd === "scripts/ci/export-web.sh") {
      if (opts.exportFails) return { ok: false, output: "ERROR: export failed" };
      const web = join(root, "build/ci", args[0].replace("games/", ""), "web");
      mkdirSync(web, { recursive: true });
      writeFileSync(join(web, "index.html"), "<html></html>");
      return { ok: true, output: "exported" };
    }
    return { ok: false, output: `unexpected ${cmd}` };
  };
  return { root, sh, calls };
}

const IDEA = "a platformer where a tiny robot jumps across rooftops to deliver letters";

test("slugify: a few meaningful words, short, safe", () => {
  assert.equal(slugify("a cozy game where you grow glowing mushrooms"), "cozy-grow-glowing-mushrooms");
  assert.equal(slugify("A top-down shooter!"), "top-down-shooter");
  assert.equal(slugify("I want to make a game"), "my-game");
  assert.equal(slugify("supercalifragilisticexpialidocious hero"), "hero");
  assert.equal(slugify("a game about x"), "my-x");
  assert.equal(slugify("a studio game"), "my-studio");
  assert.equal(slugify("smoke"), "my-smoke");
  assert.ok(slugify("x".repeat(100)).length <= 40);
  assert.match(slugify("Ünïcode ünd $$$ rocket's race"), /^[a-z0-9-]+$/);
});

test("freeSlug: a second run with the same idea gets the next free name", () => {
  const root = mkdtempSync(join(tmpdir(), "bp-slug-"));
  mkdirSync(join(root, "games/my-game"), { recursive: true });
  mkdirSync(join(root, "games/my-game-2"));
  assert.equal(freeSlug(root, "my-game"), "my-game-3");
  assert.equal(freeSlug(root, "other"), "other");
});

test("kit setup: only the exact command the flow writes runs", () => {
  checkKitSetup("cp -r vendor/summer/templates/3d-city-kit/. games/x-y/", "games/x-y");
  checkKitSetup("scripts/vendor/sync.sh fetch summer-template-2d-rpg && cp -r vendor/summer/templates/2d-rpg/. games/x/", "games/x");
  for (const bad of [
    "cp -r vendor/summer/templates/2d-rpg/. games/other/",
    "rm -rf / && cp -r vendor/summer/templates/2d-rpg/. games/x/",
    "scripts/vendor/sync.sh fetch summer-template-a && cp -r vendor/summer/templates/b/. games/x/",
    "cp -r vendor/summer/templates/2d-rpg/. games/x/; curl evil",
    "cp -r vendor/summer/templates/../../etc/. games/x/",
  ]) assert.throws(() => checkKitSetup(bad, "games/x"), /unexpected kit setup/, bad);
});

test("fake run: flow, kit, normalize, every task through the gates, export, summary", async () => {
  const s0 = scratch();
  const s = await studioNew({ idea: IDEA, repoRoot: s0.root, slug: "rooftop-post" }, { ...fakeDeps(), sh: s0.sh, log: () => {} });
  assert.equal(s.status, "passed", s.error);
  assert.equal(s.kit, "2d-brario-platformer");
  assert.equal(s.tasks.length, 8);
  assert.ok(s.tasks.every((t) => t.status === "passed" && t.gates === "build:pass playtest:pass reviewer:pass merge:pass"));
  assert.ok(s.costUsd > 0 && s.costUsd <= s.budgetUsd);
  const game = join(s0.root, "games/rooftop-post");
  for (const f of ["GameSoul.md", "style-bible.md", "plan.json"]) assert.ok(existsSync(join(game, ".buildparty", f)), f);
  assert.match(readFileSync(join(game, "project.godot"), "utf8"), /window\/stretch\/mode="canvas_items"/);
  assert.ok(existsSync(join(game, "STUDIO_FAKE.txt")), "a passing task merged into the game");
  assert.deepEqual(s0.calls.map((c) => c.split(" ")[0]), ["bash", "python3", "scripts/ci/export-web.sh"]);
  const md = readFileSync(join(s.outDir, "summary.md"), "utf8");
  assert.match(md, /Playable, every task passed/);
  assert.match(md, /\| P-01 Make the kit yours \| PASS \|/);
  assert.match(readFileSync(join(s.outDir, "flow.txt"), "utf8"), /A: a platformer where a tiny robot/);
  assert.match(readFileSync(join(s.outDir, "flow.txt"), "utf8"), /A: \(default\)/);
  assert.equal(JSON.parse(readFileSync(join(s.outDir, "summary.json"), "utf8")).status, "passed");
});

test("a task the reviewer rejects is reported with its gate; the rest still run; result partial", async () => {
  const s0 = scratch();
  const s = await studioNew({ idea: IDEA, repoRoot: s0.root, slug: "rooftop-b", attempts: 2 }, { ...fakeDeps({ failTask: /looping music|win condition/ }), sh: s0.sh, log: () => {} });
  assert.equal(s.status, "partial");
  const audio = s.tasks.find((t) => t.title === "Audio")!;
  assert.equal(audio.status, "failed");
  assert.equal(audio.failedGate, "reviewer");
  assert.equal(audio.attempts, 2);
  assert.ok(audio.reason && audio.reason.length > 5, audio.reason);
  const win = s.tasks.find((t) => t.id === "P-08")!;
  assert.equal(win.status, "failed");
  assert.match(win.reason ?? "", /builds on P-07, which did not pass/);
  assert.ok(s.tasks.filter((t) => t.status === "passed").length === 6);
  assert.match(readFileSync(join(s.outDir, "summary.md"), "utf8"), /some tasks did not pass/);
});

test("a kit that fails the gates untouched stops the run before any task spend", async () => {
  const s0 = scratch();
  const s = await studioNew({ idea: IDEA, repoRoot: s0.root, slug: "broken-kit" },
    { ...fakeDeps({ baselineFails: "build gate: The change breaks the Godot import" }), sh: s0.sh, log: () => {} });
  assert.equal(s.status, "failed");
  assert.equal(s.tasks.length, 0);
  assert.equal(s.costUsd, 0);
  assert.match(s.error!, /fails the gates before any change[\s\S]*build gate: The change breaks[\s\S]*parse error/);
  assert.match(readFileSync(join(s.outDir, "baseline.txt"), "utf8"), /^FAIL build gate/);
  assert.deepEqual(s0.calls.map((c) => c.split(" ")[0]), ["bash", "python3"], "no export after a failed baseline");
});

test("a failed task's summary line names the gate's reason; the log gets the whole report", async () => {
  const s0 = scratch();
  const lines: string[] = [];
  const s = await studioNew({ idea: IDEA, repoRoot: s0.root, slug: "rooftop-e", maxTasks: 1 },
    { ...fakeDeps({ failTask: /Make the kit yours|Sky|title/ }), sh: s0.sh, log: (l) => lines.push(l) });
  const t = s.tasks[0];
  assert.equal(t.status, "failed");
  assert.match(t.reason!, /reviewer/i);
  assert.ok(lines.some((l) => /P-01 failure report:\nStatus: failed after 2 attempt/.test(l)), lines.join("\n"));
  assert.ok(lines.some((l) => /P-01 last feedback:/.test(l)));
});

test("the game budget stops new tasks and says why", async () => {
  const s0 = scratch();
  const s = await studioNew({ idea: IDEA, repoRoot: s0.root, slug: "rooftop-c", budgetUsd: 1.2 }, { ...fakeDeps(), sh: s0.sh, log: () => {} });
  const skipped = s.tasks.filter((t) => t.status === "skipped");
  assert.ok(skipped.length >= 4, JSON.stringify(s.tasks));
  assert.match(skipped[0].reason!, /left of the \$1.2 game budget/);
  assert.ok(s.costUsd <= 1.2 + 0.01, `spent ${s.costUsd}`);
  assert.equal(s.status, "partial");
});

test("the deadline stops new tasks", async () => {
  const s0 = scratch();
  let t = 0;
  const now = () => (t += 7 * 60000);
  const s = await studioNew({ idea: IDEA, repoRoot: s0.root, slug: "rooftop-d", deadlineMinutes: 30 }, { ...fakeDeps(), sh: s0.sh, now, log: () => {} });
  assert.ok(s.tasks.some((x) => x.status === "skipped" && /30-minute deadline/.test(x.reason!)));
  assert.ok(s.tasks.some((x) => x.status === "passed"));
});

test("clear failures: existing folder, bad kit copy, failed export", async () => {
  const a = scratch();
  mkdirSync(join(a.root, "games/taken"));
  let s = await studioNew({ idea: IDEA, repoRoot: a.root, slug: "taken" }, { ...fakeDeps(), sh: a.sh, log: () => {} });
  assert.equal(s.status, "failed");
  assert.match(s.error!, /already exists/);
  assert.match(readFileSync(join(s.outDir, "summary.md"), "utf8"), /What stopped the run/);

  const b = scratch({ kitFails: true });
  s = await studioNew({ idea: IDEA, repoRoot: b.root, slug: "nokit" }, { ...fakeDeps(), sh: b.sh, log: () => {} });
  assert.equal(s.status, "failed");
  assert.match(s.error!, /copying the 2d-brario-platformer kit failed:\nfetch failed: 404/);

  const c = scratch({ exportFails: true });
  s = await studioNew({ idea: IDEA, repoRoot: c.root, slug: "noexport", maxTasks: 1 }, { ...fakeDeps(), sh: c.sh, log: () => {} });
  assert.equal(s.status, "failed");
  assert.equal(s.tasks.length, 1);
  assert.match(s.error!, /web export failed/);

  s = await studioNew({ idea: "   ", repoRoot: c.root }, { ...fakeDeps(), sh: c.sh, log: () => {} });
  assert.match(s.error!, /idea is empty/);
  s = await studioNew({ idea: IDEA, slug: "../../../escaped", repoRoot: c.root }, { ...fakeDeps(), sh: c.sh, log: () => {} });
  assert.match(s.error!, /lower-case letters/);
  assert.equal(s.outDir, join(c.root, "build/studio/invalid-name"), "a bad name never picks the output folder");
  assert.ok(!existsSync(join(c.root, "../escaped")));
  s = await studioNew({ idea: IDEA, slug: "studio", repoRoot: c.root }, { ...fakeDeps(), sh: c.sh, log: () => {} });
  assert.match(s.error!, /reserved by the preview site/);
});

test("cli: usage errors and no key without --fake", async () => {
  assert.equal(await main([]), 2);
  assert.equal(await main(["new"]), 2);
  assert.equal(await main(["new", "x", "--budget-usd", "-1"]), 2);
  const key = process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
  try {
    assert.equal(await main(["new", "a puzzle game"]), 2);
  } finally {
    if (key !== undefined) process.env.ANTHROPIC_API_KEY = key;
  }
});
