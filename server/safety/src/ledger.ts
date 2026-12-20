// T-52c: the licence ledger binds a licence to a file's bytes. Every file a
// friend uploads (class C, T-52b) is recorded here by sha256, outside the
// game's folder, so a worker or a friend can't edit it away. The publish
// licence check refuses any file whose sha256 is in the ledger as C or X,
// wherever it sits in the game and whatever it is called, even when its
// manifest line and sidecar are gone.
//
// Storage: one JSON object per line (append-only, like the T-31 audit log),
// at BP_LICENCE_LEDGER, else <repo>/data/licence-ledger.jsonl (git-ignored).
// Under `node --test` with no BP_LICENCE_LEDGER each test process gets its
// own file in the OS temp folder (deleted on exit), so test suites never
// share records. An end-to-end test that uploads in one process and
// publishes in another must set BP_LICENCE_LEDGER for both.
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export interface LedgerRecord {
  sha256: string;
  class: "C" | "X";
  /** What it is, in words ("an asset a friend uploaded"). */
  why: string;
  /** The file name when it was recorded (for the message only; never used to match). */
  name: string;
  at: string;
}

export interface LicenceLedger {
  lookup(sha256: string): LedgerRecord | undefined;
  record(r: LedgerRecord): void;
}

const HEX = /^[0-9a-f]{64}$/;

/** A ledger kept in memory (tests, or a server that injects its own). */
export class MemoryLedger implements LicenceLedger {
  private m = new Map<string, LedgerRecord>();
  constructor(records: LedgerRecord[] = []) {
    for (const r of records) this.record(r);
  }
  lookup(sha256: string): LedgerRecord | undefined {
    return this.m.get(sha256);
  }
  record(r: LedgerRecord): void {
    if (!HEX.test(r.sha256)) throw new Error("ledger records need a sha256");
    // X wins over C: the strictest record stays.
    const old = this.m.get(r.sha256);
    if (!old || (old.class === "C" && r.class === "X")) this.m.set(r.sha256, r);
  }
}

/** The append-only JSONL ledger; re-read when the file changes. Bad lines are skipped. */
export class FileLedger implements LicenceLedger {
  private mem = new MemoryLedger();
  private stamp = "";
  readonly path: string;
  // A plain field (not a parameter property): T-26f loads this file under node's strip-only TypeScript.
  constructor(path: string) {
    this.path = path;
  }

  private load(): void {
    if (!existsSync(this.path)) {
      this.mem = new MemoryLedger();
      this.stamp = "";
      return;
    }
    const s = statSync(this.path);
    const stamp = `${s.size}:${s.mtimeMs}`;
    if (stamp === this.stamp) return;
    const mem = new MemoryLedger();
    for (const line of readFileSync(this.path, "utf8").split("\n")) {
      if (!line.trim()) continue;
      try {
        const r = JSON.parse(line) as LedgerRecord;
        if (r && HEX.test(r.sha256) && (r.class === "C" || r.class === "X")) mem.record(r);
      } catch {
        // A torn last line (crash mid-write) is skipped; the rest still counts.
      }
    }
    this.mem = mem;
    this.stamp = stamp;
  }

  lookup(sha256: string): LedgerRecord | undefined {
    this.load();
    return this.mem.lookup(sha256);
  }

  record(r: LedgerRecord): void {
    if (!HEX.test(r.sha256)) throw new Error("ledger records need a sha256");
    this.load();
    if (this.mem.lookup(r.sha256)?.class === "X" || this.mem.lookup(r.sha256)?.class === r.class) return;
    mkdirSync(dirname(this.path), { recursive: true });
    appendFileSync(this.path, `${JSON.stringify({ sha256: r.sha256, class: r.class, why: r.why.slice(0, 120), name: r.name.slice(0, 120), at: r.at })}\n`);
    this.load();
  }
}

const REPO = fileURLToPath(new URL("../../../", import.meta.url));

/** Where the default ledger lives (see the header). */
export function ledgerPath(env: NodeJS.ProcessEnv = process.env): string {
  if (env.BP_LICENCE_LEDGER) return env.BP_LICENCE_LEDGER;
  if (env.NODE_TEST_CONTEXT) return testPath();
  return join(REPO, "data", "licence-ledger.jsonl");
}

let testFile: string | undefined;
/** One temp ledger per test process, deleted when it exits. */
function testPath(): string {
  if (!testFile) {
    const p = join(tmpdir(), `bp-licence-ledger-test-${process.pid}.jsonl`);
    testFile = p;
    process.once("exit", () => rmSync(p, { force: true }));
  }
  return testFile;
}

const opened = new Map<string, FileLedger>();
/** The process's ledger at ledgerPath(). */
export function defaultLedger(): LicenceLedger {
  const p = ledgerPath();
  let l = opened.get(p);
  if (!l) opened.set(p, (l = new FileLedger(p)));
  return l;
}
