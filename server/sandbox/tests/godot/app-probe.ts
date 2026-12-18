/**
 * T-26c, inside the image (deploy/isolation-check.sh): a run started through
 * the supervisor tries the real party server's /proc entries, the data volume
 * and the SQLite file. Exits 1 when anything of the app's shows up.
 */
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { godotEnv } from "../../src/godot-env.ts";
import { runGodot } from "../../src/run.ts";

const app = readdirSync("/proc")
  .filter((n) => /^\d+$/.test(n))
  .find((n) => {
    try {
      return /src\/main\.ts/.test(readFileSync(`/proc/${n}/cmdline`, "utf8"));
    } catch {
      return false;
    }
  });
if (!app) throw new Error("the party server's process is not running");
const db = process.env.DATABASE_PATH ?? "/data/buildparty.sqlite";
const work = mkdtempSync(join(tmpdir(), "bp-app-probe-"));
const game = join(work, "game");
cpSync(fileURLToPath(new URL("../fixtures/probe", import.meta.url)), game, { recursive: true });
const env = godotEnv({ BP_PROBE_APP_PID: app, BP_PROBE_DB: db }, { tmpRoot: work });
const p = runGodot("import", process.env.GODOT!, ["--headless", "--path", game, "--script", "res://app_probe.gd"], { env: env.env });
let text = "";
p.stdout.on("data", (d) => (text += d));
p.stderr.on("data", (d) => (text += d));
p.on("close", (code) => {
  rmSync(work, { recursive: true, force: true });
  const got = text.split("PROBE-BEGIN")[1]?.split("PROBE-END")[0];
  if (got === undefined) {
    console.error(`the probe did not run (exit ${code}):\n${text.slice(-3000)}`);
    process.exit(1);
  }
  console.log(got.trim());
  const leaks = ["DATABASE_PATH=", "PUBLIC_URL=", "SQLite format", "buildparty.sqlite", "src/main.ts", "server"].filter((s) => got.includes(s));
  const uid = Number(/uid=(\d+)/.exec(got)?.[1]);
  if (leaks.length || !(uid > 61000)) {
    console.error(`FAIL: the run saw ${leaks.join(", ") || "nothing secret"} as uid ${uid}`);
    process.exit(1);
  }
  console.log(`ok: pid ${app}'s environ and cmdline, /data and ${db} are out of reach; the run is uid ${uid}`);
});
