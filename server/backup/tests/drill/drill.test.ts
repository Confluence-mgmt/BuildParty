// T-40 restore drill (runs in `ci` through make backup-test):
//   create parties, games and saves on the real party server (npm start's
//   main.ts, with its backup schedule) -> an interval backup while it runs ->
//   more data -> SIGTERM (the shutdown backup) -> wipe the data dir ->
//   `backup restore --at latest` (the real CLI) -> start the server again on
//   the restored dir and check that everything is back -> the same restore
//   at boot (BACKUP_RESTORE_AT, the Fly way) -> the restored games import
//   with 0 errors and the platformer builds (Web export).
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GameStore, git } from "../../../gamestore/src/index.ts";
import { makeSave, WorldStore } from "../../../worlds/src/index.ts";

const REPO = join(import.meta.dirname, "..", "..", "..", "..");
const APP = join(REPO, "server", "app");
const CLI = join(REPO, "server", "backup", "bin", "backup.mjs");
const GODOT = process.env.GODOT;
const OUT = join(REPO, "build", "backup-drill");
const sha = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
const tmp = (p: string) => mkdtempSync(join(tmpdir(), p));

const data = tmp("bp-drill-data-");
const backupDir = tmp("bp-drill-backups-");
const children: ChildProcess[] = [];
after(() => {
  for (const c of children) if (c.exitCode === null) c.kill("SIGKILL");
});

function freePort(): Promise<number> {
  return new Promise((res, rej) => {
    const s = createServer();
    s.listen(0, "127.0.0.1", () => {
      const a = s.address();
      s.close(() => res(typeof a === "object" && a ? a.port : 0));
    });
    s.on("error", rej);
  });
}

function env(port: number, extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const e: NodeJS.ProcessEnv = {};
  // No R2 or model keys from the runner: local backups, no paid calls.
  for (const [k, v] of Object.entries(process.env)) if (!/^(R2_|ANTHROPIC_|OPENAI_|FAL_|EDGEGAP_|FLY_)/.test(k)) e[k] = v;
  return { ...e, HOST: "127.0.0.1", PORT: String(port), DATABASE_PATH: join(data, "buildparty.sqlite"), BACKUP_DIR: backupDir, BUILDPARTY_MODELS: "none", BP_HOT_RELOAD: "off", NODE_ENV: "test", ...extra };
}

interface Server {
  proc: ChildProcess;
  base: string;
  out: string[];
  waitFor(re: RegExp, ms?: number): Promise<string>;
  stop(): Promise<number | null>;
}

async function startServer(extra: Record<string, string>): Promise<Server> {
  const port = await freePort();
  const proc = spawn(process.execPath, ["--import", "tsx", "src/main.ts"], { cwd: APP, env: env(port, extra), stdio: ["ignore", "pipe", "pipe"] });
  children.push(proc);
  const out: string[] = [];
  const onData = (b: Buffer) => out.push(...b.toString("utf8").split("\n").filter(Boolean));
  proc.stdout!.on("data", onData);
  proc.stderr!.on("data", onData);
  const waitFor = async (re: RegExp, ms = 60_000) => {
    const end = Date.now() + ms;
    for (;;) {
      const hit = out.find((l) => re.test(l));
      if (hit) return hit;
      if (proc.exitCode !== null) throw new Error(`server exited ${proc.exitCode} before ${re}:\n${out.join("\n")}`);
      if (Date.now() > end) throw new Error(`timed out waiting for ${re}:\n${out.join("\n")}`);
      await new Promise((r) => setTimeout(r, 50));
    }
  };
  await waitFor(/party server on/);
  return {
    proc,
    base: `http://127.0.0.1:${port}`,
    out,
    waitFor,
    stop: () =>
      new Promise((res) => {
        proc.once("exit", (code) => res(code));
        proc.kill("SIGTERM");
      }),
  };
}

async function post(base: string, path: string, body: unknown, headers: Record<string, string> = {}) {
  const r = await fetch(base + path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
  return { status: r.status, json: (await r.json().catch(() => ({}))) as Record<string, string> };
}

function cli(args: string[]): { code: number | null; out: string } {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd: join(REPO, "server", "backup"), env: env(0), encoding: "utf8", timeout: 300_000 });
  return { code: r.status, out: `${r.stdout}\n${r.stderr}` };
}

/** Every file under a folder with its hash (game workspaces' .git link and Godot's cache aside). */
function tree(root: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string, rel: string) => {
    if (!existsSync(d)) return;
    for (const n of readdirSync(d, { withFileTypes: true })) {
      const r = rel ? `${rel}/${n.name}` : n.name;
      if (n.name === ".godot" || (n.name === ".git" && !n.isDirectory())) continue;
      if (n.isDirectory()) walk(join(d, n.name), r);
      else if (n.isFile()) out[r] = sha(readFileSync(join(d, n.name)));
    }
  };
  walk(root, "");
  return out;
}

const LEAK = /ERROR: [0-9]+ resources still in use at exit( \(run with --verbose for details\)\.)?$/;
const ERR = /(^|\s)(ERROR|SCRIPT ERROR|USER ERROR|USER SCRIPT ERROR|Parse Error):/;

test("restore drill: parties, games and saves survive backup, wipe and restore, and a restored game still builds", { timeout: 900_000 }, async () => {
  mkdirSync(OUT, { recursive: true });
  const log = (l: string) => writeFileSync(join(OUT, "drill.log"), `${l}\n`, { flag: "a" });
  rmSync(join(OUT, "drill.log"), { force: true });

  // --- 1. Data: two games (one with a version tag and uncommitted work), world saves, a call-out shot.
  const games = new GameStore({ root: join(data, "games") });
  games.create("drill-platformer", { fromKit: join(REPO, "games", "_kits", "platformer"), kitName: "mp-platformer" }, { credits: ["Ana", "Ben"] });
  writeFileSync(join(games.workspaceDir("drill-platformer"), ".buildparty-note.md"), "first version\n");
  games.commit("drill-platformer", "v1");
  games.tag("drill-platformer", "bp-v1");
  games.create("drill-smoke", { fromKit: join(REPO, "games", "smoke"), kitName: "smoke" }, { credits: ["Cy"] });
  const worlds = new WorldStore({ dataDir: join(data, "worlds") });
  const w = worlds.world("p_drillworld1", "drill-platformer");
  worlds.addSave(w.id, makeSave({ coins: 3 }, { gameVersion: "bp-v1" }));
  worlds.addSave(w.id, makeSave({ coins: 7 }, { gameVersion: "bp-v1" }));
  worlds.setThumbnail(w.id, Buffer.from("89504e470d0a1a0a0000000d4948445200000001000000010806000000", "hex"));
  worlds.close();
  mkdirSync(join(data, "callouts", "p_drillworld1", "shots"), { recursive: true });
  writeFileSync(join(data, "callouts", "p_drillworld1", "shots", "c1.jpg"), Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]));

  // --- 2. The real server with its backup schedule (every 1.2 s for the drill).
  const s1 = await startServer({ BACKUP_EVERY_MINUTES: "0.02" });
  await s1.waitFor(/backups every 0\.02 min to local/);
  const parties: { partyId: string; hostToken: string; inviteToken: string }[] = [];
  for (const hostName of ["Ana", "Ben"]) {
    const r = await post(s1.base, "/parties", { hostName });
    assert.equal(r.status, 201, JSON.stringify(r.json));
    parties.push(r.json as never);
  }
  await s1.waitFor(/backup \S+ \(interval\) done/);
  // Made after an interval backup: only the shutdown backup has it.
  const late = await post(s1.base, "/parties", { hostName: "Cy" });
  assert.equal(late.status, 201);
  parties.push(late.json as never);
  // Uncommitted work in a workspace (a worker mid-change).
  writeFileSync(join(games.workspaceDir("drill-smoke"), "wip.gd"), "extends Node\n# not committed yet\n");

  // A restore over the live data dir is refused.
  const refused = cli(["restore", "--at", "latest"]);
  assert.equal(refused.code, 1, refused.out);
  assert.match(refused.out, /not empty.*--force/s);

  assert.equal(await s1.stop(), 0, s1.out.join("\n"));
  assert.ok(s1.out.some((l) => /backup \S+ \(shutdown\) done/.test(l)), s1.out.join("\n"));
  log(s1.out.filter((l) => l.includes("[backup]")).join("\n"));

  // --- 3. What must come back.
  const want = {
    heads: Object.fromEntries(["drill-platformer", "drill-smoke"].map((id) => [id, git(["rev-parse", "main"], { gitDir: games.repoDir(id) })])),
    tags: games.listVersions("drill-platformer").map((v) => `${v.version} ${v.commit}`),
    meta: games.list().map((m) => ({ id: m.id, credits: m.credits, kit: m.kit?.name })),
    workspaces: { "drill-platformer": tree(games.workspaceDir("drill-platformer")), "drill-smoke": tree(games.workspaceDir("drill-smoke")) },
    worlds: tree(join(data, "worlds", "worlds")),
    shot: sha(readFileSync(join(data, "callouts", "p_drillworld1", "shots", "c1.jpg"))),
  };
  assert.ok(want.workspaces["drill-smoke"]["wip.gd"], "uncommitted file is in the workspace");

  // --- 4. Wipe.
  rmSync(data, { recursive: true, force: true });
  mkdirSync(data);

  // --- 5. Restore with the real CLI.
  const listed = cli(["list"]);
  assert.equal(listed.code, 0, listed.out);
  log(listed.out);
  const r = cli(["restore", "--at", "latest"]);
  assert.equal(r.code, 0, r.out);
  log(r.out);
  assert.match(r.out, /restored .* 2 games/);

  // --- 6. Everything is back.
  const back = new GameStore({ root: join(data, "games") });
  for (const [id, head] of Object.entries(want.heads)) assert.equal(git(["rev-parse", "main"], { gitDir: back.repoDir(id) }), head, `${id} main`);
  assert.deepEqual(
    back.listVersions("drill-platformer").map((v) => `${v.version} ${v.commit}`),
    want.tags,
  );
  assert.deepEqual(
    back.list().map((m) => ({ id: m.id, credits: m.credits, kit: m.kit?.name })),
    want.meta,
  );
  for (const id of ["drill-platformer", "drill-smoke"] as const) {
    assert.ok(back.isWorkspace(id), `${id} workspace is a worktree again`);
    assert.deepEqual(tree(back.workspaceDir(id)), want.workspaces[id], `${id} workspace files`);
  }
  assert.deepEqual(tree(join(data, "worlds", "worlds")), want.worlds, "world saves and thumbnail");
  const wb = new WorldStore({ dataDir: join(data, "worlds") });
  const restoredWorld = wb.listWorlds("p_drillworld1");
  assert.equal(restoredWorld.length, 1);
  assert.equal(restoredWorld[0].saves, 2);
  assert.equal(wb.saves(restoredWorld[0].worldId).length, 2);
  wb.close();
  assert.equal(sha(readFileSync(join(data, "callouts", "p_drillworld1", "shots", "c1.jpg"))), want.shot);

  // The server comes up on the restored dir: every party (the late one too), invites and host tokens work.
  // Backups on: its stop takes a shutdown backup, newer than the one restored (as a Fly restart does).
  const s2 = await startServer({ BACKUP_EVERY_MINUTES: "60" });
  await s2.waitFor(/backups every 60 min/);
  for (const p of parties) {
    const info = await fetch(`${s2.base}/parties/${p.partyId}`);
    assert.equal(info.status, 200, `party ${p.partyId}`);
    assert.equal((await fetch(`${s2.base}/invite/${p.inviteToken}`)).status, 200, "invite still valid");
    const inv = await post(s2.base, `/parties/${p.partyId}/invites`, {}, { authorization: `Bearer ${p.hostToken}` });
    assert.equal(inv.status, 201, "host token still works");
  }
  assert.equal((await fetch(`${s2.base}/parties/p_nope00000000`)).status, 404);
  assert.equal(await s2.stop(), 0);
  assert.ok(s2.out.some((l) => /\(shutdown\) done/.test(l)), "the restart took its own shutdown backup");

  // The Fly way (docs/ops/backup.md): BACKUP_RESTORE_AT=<id or time> restores at boot, before the server opens the data.
  // "latest" is refused (it would be the shutdown backup just taken); the id named is the one restored.
  const refusedBoot = await startServer({ BACKUP_EVERY_MINUTES: "0", BACKUP_RESTORE_AT: "latest" }).then(
    () => "started",
    (e: Error) => e.message,
  );
  assert.match(refusedBoot, /latest is refused/);
  const chosen = r.out.match(/restored (\S+) into/)![1];
  const s3 = await startServer({ BACKUP_EVERY_MINUTES: "0", BACKUP_RESTORE_AT: chosen });
  const restoredLine = await s3.waitFor(/\[backup\] restored \S+; the data that was there is in/);
  assert.ok(restoredLine.includes(`restored ${chosen};`), restoredLine);
  for (const p of parties) assert.equal((await fetch(`${s3.base}/parties/${p.partyId}`)).status, 200, `party ${p.partyId} after restore on boot`);
  assert.equal(await s3.stop(), 0);
  log(s3.out.filter((l) => l.includes("[backup]")).join("\n"));

  // --- 7. The restored game still builds: headless Godot import, 0 errors.
  if (!GODOT) {
    log("GODOT not set: build check skipped (CI sets it)");
    assert.ok(!process.env.CI, "CI must run the build check (GODOT)");
    return;
  }
  const home = tmp("bp-drill-godot-");
  for (const id of ["drill-platformer", "drill-smoke"]) {
    const imp: ReturnType<typeof spawnSync> = spawnSync(GODOT, ["--headless", "--path", back.workspaceDir(id), "--import"], {
      encoding: "utf8",
      timeout: 300_000,
      env: { ...process.env, XDG_DATA_HOME: join(home, "data"), XDG_CONFIG_HOME: join(home, "config"), XDG_CACHE_HOME: join(home, "cache") },
    });
    const out: string = `${String(imp.stdout)}\n${String(imp.stderr)}`;
    const errors = out.split("\n").filter((l: string) => ERR.test(l) && !LEAK.test(l));
    assert.equal(imp.status, 0, out.slice(-3000));
    assert.deepEqual(errors, [], out.slice(-3000));
    assert.ok(existsSync(join(back.workspaceDir(id), ".godot")), `${id} imported`);
    log(`${id}: Godot import exit 0, 0 errors`);
  }
  // And it builds: the platformer's Web export, the same script CI and the harness use.
  const exp = spawnSync(join(REPO, "scripts", "ci", "export-web.sh"), [back.workspaceDir("drill-platformer")], {
    encoding: "utf8",
    timeout: 600_000,
    env: { ...process.env, GODOT, BP_CI_OUT: join(OUT, "ci") },
  });
  assert.equal(exp.status, 0, `${exp.stdout}\n${exp.stderr}`.slice(-3000));
  for (const f of ["index.html", "index.wasm", "index.pck"]) assert.ok(existsSync(join(OUT, "ci", "drill-platformer", "web", f)), f);
  log("drill-platformer: Web export PASS");
  writeFileSync(join(OUT, "result.json"), JSON.stringify({ ok: true, parties: parties.length, games: 2, at: new Date().toISOString() }, null, 2));
});
