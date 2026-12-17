import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { GameStore } from "../src/store.ts";
import { LocalObjectStore } from "../src/objects.ts";

export const REPO = resolve(fileURLToPath(new URL("../../..", import.meta.url)));
export const SMOKE = join(REPO, "games/smoke");

export function tmp(prefix = "bp-gamestore-"): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

/** A store in a fresh folder, with a local object store next to it. */
export function newStore(): { store: GameStore; root: string; data: string } {
  const data = tmp();
  const root = join(data, "games");
  return { store: new GameStore({ root, objects: new LocalObjectStore(join(data, "objects")) }), root, data };
}

/** A tiny Godot project (no engine needed for the unit tests). */
export function tinyKit(extra: Record<string, string> = {}): string {
  const dir = tmp("bp-kit-");
  const files: Record<string, string> = {
    "project.godot": 'config_version=5\n\n[application]\n\nconfig/name="Tiny"\nrun/main_scene="res://main.tscn"\n',
    "main.tscn": '[gd_scene format=3]\n\n[node name="Main" type="Node2D"]\n',
    "KIT.md": "# Kit: tiny\n\n## Attribution\n\nCopied from the Tiny template (MIT), kept in `LICENSE`.\n\n## What changed\n\n- nothing\n",
    LICENSE: "MIT License\n",
    ".buildparty/GameSoul.md": "# Kit soul (never copied)\n",
    ".godot/imported/x.ctex": "cache",
    ...extra,
  };
  for (const [f, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, f)), { recursive: true });
    writeFileSync(join(dir, f), body);
  }
  return dir;
}

export function write(dir: string, f: string, body: string | Buffer): void {
  mkdirSync(dirname(join(dir, f)), { recursive: true });
  writeFileSync(join(dir, f), body);
}

/** Plain git for test setup (never the store's wrapper, so the wrapper is what is tested). */
export function sh(cwd: string, ...args: string[]): string {
  const r = spawnSync("git", ["-c", "user.name=Test", "-c", "user.email=t@example.com", "-c", "init.defaultBranch=main", ...args], { cwd, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}

/** Names in a zip (unzip -Z1). */
export function zipNames(zip: Buffer): string[] {
  const d = tmp("bp-zip-");
  writeFileSync(join(d, "x.zip"), zip);
  const r = spawnSync("unzip", ["-Z1", join(d, "x.zip")], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(r.stderr);
  return r.stdout.split("\n").filter(Boolean).sort();
}

export function unzipTo(zip: Buffer, dest: string): void {
  mkdirSync(dest, { recursive: true });
  writeFileSync(join(dest, "..", "export.zip"), zip);
  const r = spawnSync("unzip", ["-q", "-o", join(dest, "..", "export.zip"), "-d", dest], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(r.stderr);
}
