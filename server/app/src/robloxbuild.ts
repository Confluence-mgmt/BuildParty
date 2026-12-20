/**
 * T-38: a party's Roblox game. There is no headless Roblox, so there is no
 * live shared world and no web build: the build step copies the Roblox kit
 * through the Roblox adapter (T-35, T-36), the harness builds on it, and the
 * play page is a download page with the game's `.rbxl` (every step of
 * tools/roblox/check.sh passed: lint, types, Lune specs, rojo build) and a
 * 3-step guide to open it in Roblox Studio. "Publish to Roblox" is offered
 * only when the Open Cloud publish keys exist (T-37, off until Mike adds
 * them; docs/launch.md "Needs Mike").
 *
 * The .rbxl is built in a folder outside /tmp: the Roblox check's sandbox has
 * a private /tmp (T-35), so a copy there would be invisible to it.
 */
import { cpSync, existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import type { BoardState } from "@buildparty/protocol";
import { robloxEngine, type RobloxAdapterOptions } from "../../engines/roblox/adapter.ts";
import { openCloudStatus, publishPlace, PUBLISH_KEYS, type PublishResult } from "../../engines/roblox/opencloud/index.ts";
import { gameEngine } from "../../engines/registry.ts";
import type { PlayBuilder } from "./agents.ts";

/** T-37's place-publish keys (server/engines/roblox/opencloud/config.ts). */
export const ROBLOX_PUBLISH_KEYS = PUBLISH_KEYS;

export interface RobloxPublishStatus {
  on: boolean;
  /** Plain words: on, or which keys are missing. Never a key's value. */
  reason: string;
}

/** Whether "Publish to Roblox" is on: every publish key set. No network. */
export function robloxPublishStatus(env: NodeJS.ProcessEnv = process.env): RobloxPublishStatus {
  const s = openCloudStatus(env).publish;
  return s.on ? { on: true, reason: "Publishing to Roblox is on." } : { on: false, reason: `Publishing to Roblox turns on once the host's Roblox key is added. ${s.reason}` };
}

/** Publishes a place file (T-37's publishPlace: off without keys, never throws). */
export type RobloxPublisher = (placeFile: string) => Promise<PublishResult>;
export const defaultRobloxPublisher: RobloxPublisher = (placeFile) => publishPlace(placeFile);

/** What a friend hears when they ask for the live world of a Roblox game. */
export const NO_LIVE_WORLD = "Roblox games have no live shared world here yet: download the .rbxl from the play link and open it in Roblox Studio, or play the published place.";

/** True when the game in gameDir is a Roblox game (its plan.json or GameSoul.md says so). */
export function isRobloxGame(gameDir: string): boolean {
  try {
    return gameEngine(gameDir) === "roblox";
  } catch {
    return false;
  }
}

/** The 3-step guide on the download page and the party page (app/web/party/src/lib/roblox.ts has the client's copy). */
export const OPEN_STEPS = [
  "Install Roblox Studio (free) from create.roblox.com and sign in.",
  "Open the downloaded .rbxl file in Studio (File, then Open from File, or double-click it).",
  "Press Play to try it, or in the Test tab pick 2 or more players and press Start to test it together. To play it online with friends, publish it to Roblox and share the place link.",
] as const;

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** File name of a game's place in its play folder. */
export const placeName = (slug: string) => `${slug}.rbxl`;

/**
 * Builds the .rbxl of the Roblox project in projectDir with every check
 * (tools/roblox/check.sh's six steps). Copies the project into a work folder
 * under workRoot first (never /tmp). Returns the place file, or why not.
 */
export async function buildPlace(projectDir: string, workRoot: string, o: RobloxAdapterOptions & { name?: string; timeoutMs?: number; log?: (l: string) => void } = {}): Promise<{ ok: true; file: string } | { ok: false; detail: string }> {
  const engine = robloxEngine(o);
  if (!engine.isGameDir(projectDir)) return { ok: false, detail: engine.notGameReason(projectDir) };
  if (!engine.available()) return { ok: false, detail: "this server has no Roblox tools (tools/roblox/install.sh or BP_ROBLOX_BIN)" };
  mkdirSync(workRoot, { recursive: true });
  const work = mkdtempSync(join(workRoot, "rbxl-"));
  try {
    const name = o.name ?? basename(projectDir);
    const copy = join(work, name);
    cpSync(projectDir, copy, { recursive: true, filter: (src) => !/[/\\](\.git|\.buildparty|build)$/.test(src) });
    const out = join(work, "out");
    const r = await engine.export(copy, "rbxl", out, { timeoutMs: o.timeoutMs ?? 180_000, log: o.log });
    if (!r.ok) return { ok: false, detail: r.detail };
    const file = join(workRoot, `${name}-${Date.now()}-${process.pid}.rbxl`);
    renameSync(join(out, `${name}.rbxl`), file);
    return { ok: true, file };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

export interface RobloxPlayBuilderOptions extends RobloxAdapterOptions {
  /** Where place builds run (default `<playDir>/../roblox-builds`; never /tmp, never inside the served folder). */
  workRoot?: string;
  env?: NodeJS.ProcessEnv;
  log?: (line: string) => void;
}

/**
 * The play builder for Roblox games: the kit through the Roblox adapter,
 * then a download page with the .rbxl. A Godot game never reaches it
 * (agents.ts picks the builder by the game's engine).
 */
export class RobloxPlayBuilder implements PlayBuilder {
  constructor(private readonly o: RobloxPlayBuilderOptions = {}) {}

  async prepare(gameDir: string, opts: { kit?: string } = {}): Promise<void> {
    const r = await robloxEngine(this.o).newGame(opts.kit, gameDir);
    if (!r.ok) throw new Error(r.detail);
  }

  async publish({ gameDir, slug, board, playDir, firstPlayable }: { gameDir: string; slug: string; board: BoardState; playDir: string; firstPlayable?: boolean }) {
    const dir = join(playDir, slug);
    mkdirSync(dir, { recursive: true });
    const tasks = board.tasks.filter((t) => t.status !== "failed" || t.gate);
    const done = tasks.filter((t) => t.status === "done").length;
    const failed = tasks.some((t) => t.status === "failed");
    const workRoot = this.o.workRoot ?? join(dirname(playDir), "roblox-builds");
    const built = await buildPlace(gameDir, workRoot, { ...this.o, name: slug });
    const place = join(dir, placeName(slug));
    if (built.ok) {
      // Swap the new place in whole: a download never sees half a file.
      // A copy when the build folder is on another mount (rename gives EXDEV).
      try {
        renameSync(built.file, place + ".new");
      } catch {
        cpSync(built.file, place + ".new");
        rmSync(built.file, { force: true });
      }
      renameSync(place + ".new", place);
      this.o.log?.(`roblox place of ${slug}: ${statSync(place).size} bytes`);
    } else {
      this.o.log?.(`roblox place of ${slug} not built: ${built.detail}${existsSync(place) ? " (the last place stays)" : ""}`);
    }
    const publish = robloxPublishStatus(this.o.env);
    const card = board.cards.find((c) => c.kind === "merged" || c.kind === "pitch");
    const have = existsSync(place);
    writeFileSync(
      join(dir, "index.html"),
      `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(slug)} (Roblox)</title>
<style>body{font:16px system-ui,sans-serif;max-width:40rem;margin:2rem auto;padding:0 1rem;background:#101418;color:#e8eef2}h1{font-size:1.4rem}a.dl{display:inline-block;padding:.6rem 1rem;border-radius:.5rem;background:#3d7bfd;color:#fff;text-decoration:none;font-weight:600}.note{color:#f5c26b}li{margin:.4rem 0}</style>
</head><body>
<h1 id="game">${esc(slug)}</h1>
<p>A Roblox game${card ? `: ${esc(card.oneLine)}` : ""}</p>
${have ? `<p><a class="dl" id="download" href="${esc(placeName(slug))}" download>Download ${esc(placeName(slug))}</a></p>` : `<p class="note" id="no-place">The .rbxl isn't built yet${built.ok ? "" : `: ${esc(built.detail)}`}.</p>`}
<h2>How to open it</h2>
<ol id="steps">${OPEN_STEPS.map((s) => `<li>${esc(s)}</li>`).join("")}</ol>
<p class="note" id="publish">${esc(publish.reason)}</p>
<p>No live shared world for Roblox games here yet: you play them in Roblox Studio or a published place.</p>
<p>${done} of ${tasks.length} tasks done.</p>
</body></html>
`,
    );
    const ok = have && built.ok && (firstPlayable ? done > 0 && !failed : tasks.length > 0 && done === tasks.length);
    return {
      path: `/play/${slug}/`,
      ok,
      detail: `${done} of ${tasks.length} tasks done; ${built.ok ? "Roblox place built" : `no new Roblox place (${built.detail})`}`,
    };
  }
}
