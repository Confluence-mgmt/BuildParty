// The adapter conformance suite (T-34). Every EngineAdapter must pass it; a
// new engine (Roblox, T-35) adds one fixture and one line in
// conformance.test.ts. Capability-aware: a step the engine says it does not
// support is skipped, and the suite checks that the adapter then has no such
// method, so callers can trust `supports`.
//
// Two levels: the contract (shape, kits, new games, refusals) runs anywhere
// with no engine tools; the runtime checks (check, test, build, play,
// screenshot, export, live reload, changed-file check) run when the fixture
// asks for them and the engine's tools are on this machine.
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, before, after } from "node:test";
import { registeredEngines } from "./registry.ts";
import { CAPABILITIES, REQUIRED, type Capability, type EngineAdapter } from "./types.ts";

export interface ConformanceFixture {
  /** A small game of this engine that passes every check. Never written to: the suite works on copies. */
  goodGame: string;
  /** Makes a copy of the good game fail the check (a syntax error the engine must catch). */
  breakGame(dir: string): void;
  /** Makes a copy differ from the good game in one file (game-relative path returned) that still checks. */
  touchGame(dir: string): string;
  /** Run the runtime checks (they need the engine's tools; slow). */
  runtime: boolean;
  /** Export targets whose runtime check runs elsewhere (T-45: Godot desktop has its own CI job): target -> why skipped. */
  skipExports?: Readonly<Record<string, string>>;
}

/** The members an adapter has for each capability, beyond `supports`. */
const MEMBERS: Partial<Record<Capability, (keyof EngineAdapter)[]>> = {
  test: ["test"],
  runHeadless: ["runHeadless", "playtester"],
  screenshot: ["screenshot"],
  liveReload: ["liveReload"],
};

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export function conformance(make: () => EngineAdapter, fx: ConformanceFixture): void {
  const engine = make();
  const can = (c: Capability) => engine.supports[c];
  // Asked for but no tools: fail, never skip (a broken install must not turn the job green).
  const runtimeSkip = fx.runtime ? false : `runtime checks off (npm run test:${engine.id} runs them)`;
  let tmp = "";
  const copy = (name: string) => {
    const dir = join(tmp, name);
    cpSync(fx.goodGame, dir, { recursive: true, filter: (p) => !/[/\\](\.godot|build)$/.test(p) });
    return dir;
  };

  describe(`engine adapter conformance: ${engine.id}`, () => {
    before(() => {
      tmp = mkdtempSync(join(tmpdir(), `bp-conformance-${engine.id}-`));
    });
    after(() => rmSync(tmp, { recursive: true, force: true }));

    describe("contract", () => {
      it("is registered under its id and has a label", () => {
        assert.ok(registeredEngines().includes(engine.id));
        assert.ok(engine.label.length > 0);
      });

      it("declares every capability, and every required one is supported", () => {
        for (const c of CAPABILITIES) assert.equal(typeof engine.supports[c], "boolean", `supports.${c}`);
        assert.deepEqual(Object.keys(engine.supports).sort(), [...CAPABILITIES].sort());
        for (const c of REQUIRED) assert.equal(engine.supports[c], true, `${c} is required`);
      });

      it("has the members of exactly the capabilities it supports", () => {
        for (const [c, members] of Object.entries(MEMBERS) as [Capability, (keyof EngineAdapter)[]][]) {
          for (const m of members) assert.equal(engine[m] !== undefined, can(c), `${String(m)} present iff supports.${c}`);
        }
        assert.equal(engine.exportTargets.length > 0, can("export"));
      });

      it("lists kits with unique slugs, at least one on this machine", () => {
        const kits = engine.kits();
        assert.ok(kits.length > 0);
        assert.equal(new Set(kits.map((k) => k.slug)).size, kits.length);
        for (const k of kits) assert.ok(k.slug && k.label, JSON.stringify(k));
        assert.ok(kits.some((k) => k.local), "no kit is ready to copy");
      });

      it("tells its own game folders from anything else", () => {
        assert.equal(engine.isGameDir(fx.goodGame), true);
        const empty = join(tmp, "empty");
        mkdirSync(empty, { recursive: true });
        assert.equal(engine.isGameDir(empty), false);
        assert.equal(engine.isGameDir(join(tmp, "missing")), false);
        assert.match(engine.notGameReason(empty), /empty/);
      });

      it("starts a new game from every kit that is on this machine", async () => {
        for (const k of engine.kits().filter((k) => k.local)) {
          const dir = join(tmp, `new-${k.slug}`);
          const r = await engine.newGame(k.slug, dir);
          assert.equal(r.ok, true, `${k.slug}: ${r.detail}`);
          assert.equal(r.kit, k.slug);
          assert.equal(engine.isGameDir(dir), true, k.slug);
        }
      });

      it("leaves a folder that already holds a game alone", async () => {
        const dir = copy("existing");
        const before = snapshot(dir);
        const r = await engine.newGame(engine.kits().find((k) => k.local)!.slug, dir);
        assert.equal(r.ok, true);
        assert.deepEqual(snapshot(dir), before);
      });

      it("refuses an unknown kit, and falls back to a stand-in when given one", async () => {
        const r = await engine.newGame("no-such-kit", join(tmp, "unknown"));
        assert.equal(r.ok, false);
        const s = await engine.newGame("no-such-kit", join(tmp, "stand-in"), { standIn: fx.goodGame });
        assert.equal(s.ok, true, s.detail);
        assert.equal(engine.isGameDir(join(tmp, "stand-in")), true);
      });

      it("refuses an export target it does not have", async () => {
        const r = await engine.export(fx.goodGame, "no-such-target", join(tmp, "nope"));
        assert.equal(r.ok, false);
        assert.equal(existsSync(join(tmp, "nope")), false);
      });

      it("accepts an unchanged copy in the changed-file check, without running tools", { skip: !engine.checkChanged && "no changed-file check" }, async () => {
        const r = await engine.checkChanged!(copy("same"), fx.goodGame);
        assert.equal(r.ok, true, r.reason);
        assert.equal(r.checked, 0);
      });
    });

    describe("runtime", { skip: runtimeSkip }, () => {
      before(() => {
        if (!engine.available()) assert.fail(`runtime checks asked for, but ${engine.label}'s tools are not on this machine`);
      });

      it("check passes the good game", async () => {
        const r = await engine.check(copy("check-good"), join(tmp, "out-check-good"));
        assert.equal(r.ok, true, r.logTail);
      });

      it("check fails a broken game", async () => {
        const dir = copy("check-bad");
        fx.breakGame(dir);
        const r = await engine.check(dir, join(tmp, "out-check-bad"));
        assert.equal(r.ok, false, "a broken game passed the check");
        assert.ok(r.steps.some((s) => !s.ok));
      });

      it("test runs the game's own tests", { skip: !can("test") && "no unit tests" }, async () => {
        const r = await engine.test!(copy("test"), join(tmp, "out-test"));
        assert.equal(r.ok, true, r.logTail);
      });

      it("build runs every CI check on the good game", async () => {
        const r = await engine.build(copy("build"), join(tmp, "out-build"));
        assert.equal(r.ok, true, r.logTail);
        if (can("screenshot")) assert.ok(r.screenshot && existsSync(r.screenshot), "build gave no screenshot");
      });

      it("plays the game headless", { skip: !can("runHeadless") && "no headless play" }, async () => {
        const r = await engine.runHeadless!(copy("play"), join(tmp, "out-play"), { seconds: 3 });
        assert.equal(r.ok, true, r.reason);
        assert.ok(r.frames > 0);
      });

      it("takes screenshots", { skip: !can("screenshot") && "no screenshots" }, async () => {
        const shots = await engine.screenshot!(copy("shot"), join(tmp, "out-shot"), { seconds: 2 });
        assert.ok(shots.length > 0, "no screenshots");
        for (const s of shots) assert.deepEqual(readFileSync(s).subarray(0, 8), PNG, s);
      });

      for (const target of engine.exportTargets) {
        it(`exports for ${target}`, { skip: fx.skipExports?.[target] ?? false }, async () => {
          const out = join(tmp, `export-${target}`);
          const r = await engine.export(copy(`export-src-${target}`), target, out, { logFile: join(tmp, `export-${target}.log`) });
          assert.equal(r.ok, true, r.detail);
          assert.ok(statSync(out).isDirectory());
        });
      }

      it("packs a live-reload patch", { skip: !can("liveReload") && "no live reload" }, async () => {
        const dir = copy("reload");
        await engine.liveReload!.prepare(dir, join(tmp, "reload-import.log"));
        const file = fx.touchGame(dir);
        const r = await engine.liveReload!.pack({ gameDir: dir, files: [`res://${file}`], outFile: join(tmp, "patch", "p1.pck"), scratchRoot: join(tmp, "scratch") });
        assert.ok(r.bytes > 0);
        assert.match(r.sha256, /^[0-9a-f]{64}$/);
      });

      it("changed-file check catches a broken change and passes a good one", { skip: !engine.checkChanged && "no changed-file check" }, async () => {
        const good = copy("changed-good");
        const file = fx.touchGame(good);
        const ok = await engine.checkChanged!(good, fx.goodGame);
        assert.equal(ok.ok, true, ok.reason);
        assert.ok(ok.checked >= (file.endsWith(".gd") ? 1 : 0));
        const bad = copy("changed-bad");
        fx.breakGame(bad);
        const r = await engine.checkChanged!(bad, fx.goodGame);
        assert.equal(r.ok, false, "a broken change passed");
      });
    });
  });
}

/** A folder's top-level file names and contents (for "left alone" checks). */
function snapshot(dir: string): Record<string, string> {
  return Object.fromEntries(
    readdirSync(dir)
      .filter((f) => statSync(join(dir, f)).isFile())
      .sort()
      .map((f) => [f, readFileSync(join(dir, f), "utf8")]),
  );
}
