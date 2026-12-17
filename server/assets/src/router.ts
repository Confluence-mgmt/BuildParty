// The asset router: one generate() for every 2D image an agent needs. It
// reuses a matching asset from the manifest, else tries the providers that
// fit the kind and have a key, within the party's budget, with a retry each,
// and always ends at the placeholder so nothing blocks. Then it
// post-processes, writes the file and its Godot .import, and records it in
// .buildparty/assets.json.
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { AssetBudget, DEFAULT_PARTY_ASSET_BUDGET } from "./budget.ts";
import { writeImport } from "./godot.ts";
import { findReusable, readManifest, recordAsset } from "./manifest.ts";
import { flattenToWhite, isBlank, postProcess } from "./post.ts";
import { FalFlux } from "./providers/fal.ts";
import { OpenAIImages } from "./providers/openai.ts";
import { PlaceholderProvider } from "./providers/placeholder.ts";
import type { ContentLevel } from "../../safety/src/levels.ts";
import { buildPrompt, seedFrom, sha256, slugify, styleHash, toStyle } from "./style.ts";
import { DEFAULT_SIZE, DEFAULT_TRANSPARENT, KINDS, type AssetKind, type AssetProvider, type AssetRecord, type GenerateRequest, type ProviderImage, type ProviderRequest } from "./types.ts";

/**
 * Which paid provider to try first, per kind. OpenAI follows long style
 * rules more closely and has real transparency; FLUX schnell is cheaper and
 * fine for textures. Guess from the docs, revisit after the live suite.
 */
export const PREFERENCE: Record<AssetKind, string[]> = {
  "style-frame": ["openai-images", "fal"],
  sprite: ["openai-images", "fal"],
  ui: ["openai-images", "fal"],
  icon: ["openai-images", "fal"],
  tile: ["fal", "openai-images"],
};

export interface RouterOptions {
  /** Absolute path of the game folder (games/<slug>). */
  gameDir: string;
  /** The party's image budget; defaults to BP_ASSET_BUDGET_USD or $1. */
  budget?: AssetBudget;
  /** Paid providers; default OpenAI and fal, each active only with its key. */
  providers?: AssetProvider[];
  /** Extra tries per provider after a failure (default 1). */
  retries?: number;
  retryDelayMs?: number;
  /** Only this provider id (and the placeholder). Default BP_ASSET_PROVIDER. */
  only?: string;
  log?: (line: string) => void;
  now?: () => Date;
  /** T-31: the party's content level, added to every image prompt (read per call). */
  contentLevel?: () => ContentLevel;
  /** Base URL that serves the game folder, for local references (default BP_ASSET_BASE_URL, else /game-files/<game>/). */
  baseUrl?: string;
}

export interface GenerateResult extends AssetRecord {
  /** Absolute path of the file. */
  path: string;
  /** True when an earlier identical asset was returned instead of a new one. */
  reused: boolean;
}

const rank = (order: string[], id: string) => (order.includes(id) ? order.indexOf(id) : 99);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function defaultProviders(): AssetProvider[] {
  return [new OpenAIImages(), new FalFlux()];
}

export class AssetRouter {
  readonly budget: AssetBudget;
  private providers: AssetProvider[];
  private placeholder = new PlaceholderProvider();
  private log: (line: string) => void;

  constructor(private o: RouterOptions) {
    this.budget = o.budget ?? new AssetBudget(DEFAULT_PARTY_ASSET_BUDGET);
    this.providers = o.providers ?? defaultProviders();
    this.log = o.log ?? ((l) => process.stderr.write(`[assets] ${l}\n`));
  }

  /** Paid providers with a key, in preference order for the kind. */
  chain(kind: AssetKind): AssetProvider[] {
    const only = this.o.only ?? process.env.BP_ASSET_PROVIDER;
    const order = PREFERENCE[kind];
    return this.providers
      .filter((p) => p.available() && (!only || p.id === only))
      .sort((a, b) => rank(order, a.id) - rank(order, b.id));
  }

  async generate(req: GenerateRequest): Promise<GenerateResult> {
    if (!KINDS.includes(req.kind)) throw new Error(`unknown asset kind ${req.kind}`);
    const subject = req.prompt.replace(/\s+/g, " ").trim();
    if (!subject) throw new Error("an asset needs a prompt");
    const style = toStyle(req.styleBible);
    const size = req.size ?? DEFAULT_SIZE[req.kind];
    if (!(size.width >= 8 && size.height >= 8 && size.width <= 4096 && size.height <= 4096)) throw new Error("size must be 8 to 4096 pixels a side");
    const transparent = req.transparent ?? DEFAULT_TRANSPARENT[req.kind];
    const sHash = styleHash(style);
    const level = req.contentLevel ?? this.o.contentLevel?.();
    // The level joins the reuse key only when set, so older manifests keep matching.
    const refNotes: string[] = [];
    const refList = req.references?.length ? await this.references(req.references, refNotes) : [];
    const references = refList.length ? refList : undefined;
    const key = sha256(JSON.stringify([req.kind, subject, sHash, size.width, size.height, transparent, req.seed ?? null, ...(level ? [level] : []), ...(references ? [references] : [])]));

    const old = findReusable(this.o.gameDir, key);
    // A placeholder is only reused while no paid provider could do better (no key yet).
    if (old && !(old.provider === "placeholder" && this.chain(req.kind).length > 0)) {
      this.log(`reuse ${old.file} for "${subject}"`);
      return { ...old, path: join(this.o.gameDir, old.file), reused: true };
    }

    const preq: ProviderRequest = { kind: req.kind, prompt: buildPrompt(req.kind, subject, style, transparent, level), style, size, transparent, seed: req.seed ?? seedFrom(key), subject, ...(references ? { references } : {}) };
    const notes: string[] = [...refNotes];
    let img: ProviderImage | undefined;
    const chain = this.chain(req.kind);
    if (chain.length === 0) notes.push("no image key (OPENAI_API_KEY or FAL_KEY), placeholder used");
    for (const p of chain) {
      const est = p.estimate(preq);
      if (!this.budget.reserve(est)) {
        notes.push(`${p.id}: $${est.toFixed(3)} is over the party's image budget ($${this.budget.left.toFixed(3)} left)`);
        continue;
      }
      for (let attempt = 0; attempt <= (this.o.retries ?? 1) && !img; attempt++) {
        // Each try is reserved and settled on its own: a retry costs money too.
        if (attempt > 0 && !this.budget.reserve(est)) {
          notes.push(`${p.id}: no budget left for a retry`);
          break;
        }
        let charged = 0;
        try {
          const got = await p.generate(preq);
          charged = got.cost;
          // Rosebud's fix: a blank answer is a failed try (still paid for), not an asset.
          const blank = await isBlank(got.bytes, preq.transparent && got.alpha);
          if (blank) throw new Error(blank);
          img = got;
        } catch (e) {
          notes.push(`${p.id} try ${attempt + 1}: ${(e as Error).message.slice(0, 200)}`);
          this.log(notes.at(-1)!);
          if (attempt < (this.o.retries ?? 1)) await sleep(this.o.retryDelayMs ?? 1500);
        } finally {
          this.budget.settle(est, charged);
        }
      }
      if (img) break;
    }
    img ??= await this.placeholder.generate(preq);

    const post = await postProcess(img.bytes, { kind: req.kind, size, transparent, alpha: img.alpha, kernel: img.provider === "placeholder" ? "nearest" : "lanczos3" });
    // Upgrading a placeholder keeps its file name, so the game's references still work.
    const name = old ? old.id.slice(req.kind.length + 1) : this.freeName(req.kind, req.name ? slugify(req.name) : slugify(subject));
    const file = req.kind === "style-frame" ? join(".buildparty", "style-frames", `${name}.png`) : join("assets", "generated", req.kind, `${name}.png`);
    const abs = join(this.o.gameDir, file);
    atomicWrite(abs, post.png);
    let resPath: string | undefined;
    if (req.kind === "style-frame") {
      // Godot imports every image under the project; style frames are for people.
      const ignore = join(dirname(abs), ".gdignore");
      if (!existsSync(ignore)) writeFileSync(ignore, "");
    } else {
      resPath = `res://${relative(this.o.gameDir, abs).split("\\").join("/")}`;
      writeImport(abs, resPath);
    }
    const rec: AssetRecord = {
      id: `${req.kind}-${name}`,
      kind: req.kind,
      file: file.split("\\").join("/"),
      ...(resPath ? { resPath } : {}),
      provider: img.provider,
      model: img.model,
      prompt: subject,
      seed: img.seed,
      cost: img.cost,
      license: img.license,
      width: post.width,
      height: post.height,
      transparent,
      styleHash: sHash,
      key,
      createdAt: (this.o.now?.() ?? new Date()).toISOString(),
      ...(notes.length ? { note: notes.join(" | ") } : {}),
    };
    recordAsset(this.o.gameDir, rec);
    this.log(`${rec.file} by ${rec.provider} (${rec.model}) $${rec.cost.toFixed(3)}${rec.note ? ` note: ${rec.note}` : ""}`);
    return { ...rec, path: abs, reused: false };
  }

  /**
   * References as URLs (Rosebud: base64 references were ignored). A path in
   * the game folder is flattened onto white, saved under .buildparty/refs/
   * (Godot skips it) and handed over by its URL.
   */
  async references(refs: string[], notes: string[] = []): Promise<string[]> {
    const out: string[] = [];
    const root = realpathSync(resolve(this.o.gameDir));
    const rawBase = this.o.baseUrl ?? process.env.BP_ASSET_BASE_URL ?? `http://localhost:2567/game-files/${basename(root)}/`;
    const base = rawBase.endsWith("/") ? rawBase : `${rawBase}/`;
    for (const r of refs) {
      if (/^https:\/\//i.test(r)) {
        out.push(r);
        continue;
      }
      if (/^(data:|[a-z]+:)/i.test(r) || /^[A-Za-z0-9+/=]{200,}$/.test(r)) throw new Error("references must be https URLs or files in the game, not base64 or other schemes");
      const abs = resolve(root, r);
      // realpath: a symlink in the game folder must not reach a file outside it.
      const real = existsSync(abs) ? realpathSync(abs) : "";
      if (!real.startsWith(root + sep) || !statSync(real).isFile()) throw new Error(`reference ${r} is not a file in the game folder`);
      // A provider can only fetch a public https URL; without one, a local reference is dropped, not paid for.
      if (!/^https:\/\//i.test(base)) {
        notes.push(`reference ${r} skipped: set BP_ASSET_BASE_URL to a public https URL to send game files as references`);
        continue;
      }
      const flat = await flattenToWhite(readFileSync(real));
      const file = join(".buildparty", "refs", `${sha256(flat.toString("base64")).slice(0, 16)}.png`);
      const dest = join(root, file);
      if (!existsSync(dest)) atomicWrite(dest, flat);
      const ignore = join(dirname(dest), ".gdignore");
      if (!existsSync(ignore)) writeFileSync(ignore, "");
      out.push(new URL(file.split(sep).join("/"), base).href);
    }
    return out;
  }

  /** name, or name-2, name-3... when another asset of the kind already has it. */
  private freeName(kind: AssetKind, name: string): string {
    const taken = new Set(readManifest(this.o.gameDir).assets.filter((a) => a.kind === kind).map((a) => a.id));
    let n = name;
    for (let i = 2; taken.has(`${kind}-${n}`) || this.pending.has(`${kind}-${n}`); i++) n = `${name}-${i}`;
    this.pending.add(`${kind}-${n}`);
    return n;
  }

  /** Names handed out by this router but maybe not yet in the manifest (parallel calls). */
  private pending = new Set<string>();
}

/** Write via a temp name unique to this call, so parallel workers never share one. */
function atomicWrite(abs: string, body: Buffer): void {
  mkdirSync(dirname(abs), { recursive: true });
  const tmp = `${abs}.tmp-${process.pid}-${Math.random().toString(36).slice(2)}`;
  writeFileSync(tmp, body);
  renameSync(tmp, abs);
}
