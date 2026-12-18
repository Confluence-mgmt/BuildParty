// PublishChecks (T-31): the gate a game version passes before it goes into the
// gallery (T-29 calls run()). Three layers: T-06's IP guard (instant, no
// model), the Haiku text check, and the Haiku vision check, all against the
// written policy. Every "never allowed" category blocks at every level; a game
// that needs a higher level than it is set to blocks too; a check that cannot
// finish blocks (fail closed). Issues say what to change in plain words.
import { findIp } from "../../flow/src/guard.ts";
import { ClassifierError, type ImageItem, type SafetyClassifier, type TextItem, type Verdict } from "./classifier.ts";
import { extract, imageMime, kitHashes } from "./extract.ts";
import { fits, LEVEL_LABEL, maxLevel, type ContentLevel } from "./levels.ts";
import { CATEGORY_FIX, CATEGORY_LABEL, type Category } from "./policy.ts";
import { licenceReport, type ModelLicence } from "./licence.ts";
import type { LicenceLedger } from "./ledger.ts";

/** The version T-29 wants to publish (shape agreed with T-29). */
export interface PublishCheckInput {
  gameId: string;
  version: string;
  title: string;
  pitch: string;
  tags: string[];
  /** The level the publisher set for this game. */
  contentLevel: ContentLevel;
  /** The cover image, when it is not one of the game's files. */
  cover?: Buffer;
  /** A file of the game at this version (relative path), or undefined. */
  read(path: string): Buffer | undefined;
  /** Every file of the game at this version. */
  files: string[];
  /** The account publishing (required: an empty id fails, so a ban can't be skipped). */
  publisherId: string;
}

export type IssueCategory = Category | "level" | "check" | "banned" | "licence";

export interface PublishIssue {
  /** Where: "title", "pitch", "cover" or a file path. */
  field: string;
  /** What is wrong and what to change, in plain words. */
  message: string;
  category: IssueCategory;
  /** Just the change to make. */
  fix: string;
}

export interface PublishResult {
  pass: boolean;
  issues: PublishIssue[];
  /** The lowest content level the whole game fits (as far as the check could tell). */
  level: ContentLevel;
  checked: { texts: number; images: number; kitFiles: number };
  spentUsd: number;
  /** T-52c: the 3D models that passed the licence check and where each licence came from. */
  models?: ModelLicence[];
  /** T-52c: things to tell the publisher that don't block (unverified licences, ignored licence files). */
  notes?: string[];
}

export interface PublishChecks {
  run(input: PublishCheckInput): Promise<PublishResult>;
}

export interface PublishChecksOptions {
  /** The model check; a factory gives each run its own (spend cap per publish). */
  classifier: SafetyClassifier | (() => SafetyClassifier);
  /** True when this account may not publish (admin ban). */
  isBanned?: (accountId: string) => boolean;
  /** Hashes of known-safe kit files; default: every file under games/_kits and games/_shared. */
  known?: Set<string>;
  /** T-52c: upload records by sha256 (default: the process ledger). */
  ledger?: LicenceLedger;
  /** Most images one publish may hold that are not kit files. */
  maxImages?: number;
  /** Most characters of text one publish checks. */
  maxChars?: number;
}

/** Image bytes above this are refused (the API's 5 MB base64 limit). */
export const MAX_IMAGE_BYTES = 3_750_000;
const TEXT_BATCH_CHARS = 12_000;
const TEXT_PIECE_CHARS = 3_000;
const IMAGE_BATCH = 8;
const IMAGE_BATCH_BYTES = 12_000_000;

function quote(s: string, n = 60): string {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
}

/** Split long text into pieces (on line breaks when possible). */
function pieces(text: string): string[] {
  if (text.length <= TEXT_PIECE_CHARS) return [text];
  const out: string[] = [];
  let cur = "";
  for (const line of text.split("\n")) {
    if (cur && cur.length + line.length + 1 > TEXT_PIECE_CHARS) {
      out.push(cur);
      cur = "";
    }
    for (let i = 0; i < line.length; i += TEXT_PIECE_CHARS) {
      const part = line.slice(i, i + TEXT_PIECE_CHARS);
      if (cur && cur.length + part.length + 1 > TEXT_PIECE_CHARS) {
        out.push(cur);
        cur = "";
      }
      cur = cur ? `${cur}\n${part}` : part;
    }
  }
  if (cur) out.push(cur);
  return out;
}

function batches<T>(items: T[], size: (t: T) => number, maxSize: number, maxCount: number): T[][] {
  const out: T[][] = [];
  let cur: T[] = [];
  let total = 0;
  for (const it of items) {
    const s = size(it);
    if (cur.length && (total + s > maxSize || cur.length >= maxCount)) {
      out.push(cur);
      cur = [];
      total = 0;
    }
    cur.push(it);
    total += s;
  }
  if (cur.length) out.push(cur);
  return out;
}

export function createPublishChecks(o: PublishChecksOptions): PublishChecks {
  const maxImages = o.maxImages ?? 48;
  const maxChars = o.maxChars ?? 80_000;
  return {
    async run(input: PublishCheckInput): Promise<PublishResult> {
      const issues: PublishIssue[] = [];
      let classifier: SafetyClassifier;
      try {
        classifier = typeof o.classifier === "function" ? o.classifier() : o.classifier;
      } catch (e) {
        const why = e instanceof Error ? e.message : String(e);
        return {
          pass: false,
          issues: [{ field: "game", category: "check", fix: "Nothing is published yet; try again later.", message: `The safety check couldn't start (${why.slice(0, 200)}). Nothing is published yet; try again later.` }],
          level: "everyone",
          checked: { texts: 0, images: 0, kitFiles: 0 },
          spentUsd: 0,
        };
      }
      const add = (field: string, category: IssueCategory, what: string, fix: string) => {
        // One issue per field and category is enough to act on.
        if (issues.some((i) => i.field === field && i.category === category)) return;
        issues.push({ field, category, fix, message: `${what} ${fix}`.trim() });
      };
      const spent0 = classifier.spentUsd;
      let level: ContentLevel = "everyone";
      let models: ModelLicence[] = [];
      let notes: string[] = [];
      const done = (): PublishResult => ({
        pass: issues.length === 0,
        issues,
        level,
        checked: { texts: textCount, images: imageCount, kitFiles },
        spentUsd: classifier.spentUsd - spent0,
        ...(models.length ? { models } : {}),
        ...(notes.length ? { notes } : {}),
      });
      let textCount = 0;
      let imageCount = 0;
      let kitFiles = 0;

      if (!input.publisherId?.trim()) {
        add("account", "check", "Publishing needs a signed-in account.", "Sign in, then publish again.");
        return done();
      }
      if (o.isBanned?.(input.publisherId)) {
        add("account", "banned", "This account can't publish right now (an admin turned publishing off).", "Ask an admin if you think that's a mistake.");
        return done();
      }

      // 0. T-52b asset licences: instant, no model. A refused licence stops here (no model spend on a game that can't go out).
      const known = o.known ?? kitHashes();
      const rep = licenceReport(input.files, input.read, { known, ...(o.ledger ? { ledger: o.ledger } : {}) });
      models = rep.models;
      notes = rep.notes;
      for (const i of rep.issues) add(i.field, "licence", i.message, i.fix);
      if (rep.issues.length) return done();

      const ex = extract({ files: input.files, read: input.read }, known, { models: new Set(models.map((m) => m.file)), parts: new Set(models.flatMap((m) => m.parts)) });
      kitFiles = ex.kitFiles;
      const texts: { where: string; text: string }[] = [
        { where: "title", text: input.title },
        { where: "pitch", text: input.pitch },
        ...(input.tags.length ? [{ where: "tags", text: input.tags.join(", ") }] : []),
        ...ex.texts,
      ].filter((t) => t.text.trim());

      // 1. T-06's IP guard: instant, no model.
      for (const t of texts) {
        const hit = findIp(t.text);
        if (hit) add(t.where, "ip", `"${t.where}" names "${hit.name}", which is someone else's game or brand.`, `Make it your own: ${hit.take}`);
      }

      // 2. Text through the model.
      const totalChars = texts.reduce((n, t) => n + t.text.length, 0);
      if (totalChars > maxChars) {
        add("game", "check", `The game has more text than one check can read (${totalChars} characters, the limit is ${maxChars}).`, "Trim long texts or split the game, then publish again.");
        return done();
      }
      const textItems: (TextItem & { source: string })[] = [];
      for (const t of texts) for (const p of pieces(t.text)) textItems.push({ id: `t${textItems.length + 1}`, where: t.where, text: p, source: p });
      textCount = textItems.length;

      // 3. Images: the cover first, then the game's own art (kit copies skipped).
      const imgs: { where: string; bytes: Buffer }[] = [...(input.cover ? [{ where: "cover", bytes: input.cover }] : []), ...ex.images];
      for (const f of ex.unreadable) {
        if (/\.(scn|res)$/i.test(f)) add(f, "check", `"${f}" is a binary scene or resource the check can't read.`, "Save it as text (.tscn or .tres), or remove it.");
        else add(f, "check", `"${f}" is not a picture the check can read.`, "Save it as PNG, JPEG, GIF or WebP, or remove it.");
      }
      const imageItems: ImageItem[] = [];
      for (const im of imgs) {
        const mime = imageMime(im.bytes);
        if (!mime) {
          add(im.where, "check", `"${im.where}" is not a picture the check can read.`, "Use a PNG or JPEG.");
          continue;
        }
        if (im.bytes.length > MAX_IMAGE_BYTES) {
          add(im.where, "check", `"${im.where}" is too big to check (${(im.bytes.length / 1e6).toFixed(1)} MB).`, "Shrink it below 3.7 MB.");
          continue;
        }
        imageItems.push({ id: `i${imageItems.length + 1}`, where: im.where, bytes: im.bytes, mime });
      }
      if (imageItems.length > maxImages) {
        add("game", "check", `The game has ${imageItems.length} new pictures; one check reads up to ${maxImages}.`, "Remove unused pictures, then publish again.");
        return done();
      }
      imageCount = imageItems.length;

      const verdicts: { where: string; v: Verdict; image: boolean }[] = [];
      try {
        for (const b of batches(textItems, (t) => t.text.length, TEXT_BATCH_CHARS, 40)) {
          const out = await classifier.text(b.map(({ id, where, text }) => ({ id, where, text })));
          for (const v of out) verdicts.push({ where: b.find((t) => t.id === v.id)!.where, v, image: false });
        }
        for (const b of batches(imageItems, (i) => i.bytes.length, IMAGE_BATCH_BYTES, IMAGE_BATCH)) {
          const out = await classifier.images(b);
          for (const v of out) verdicts.push({ where: b.find((i) => i.id === v.id)!.where, v, image: true });
        }
      } catch (e) {
        const why = e instanceof ClassifierError ? e.message : "something went wrong";
        add("game", "check", `The safety check couldn't finish (${why}).`, "Nothing is published yet; try again in a minute.");
        return done();
      }

      for (const { where, v, image } of verdicts) {
        for (const f of v.flags) {
          const what = image ? `The picture "${where}" looks like ${CATEGORY_LABEL[f.category]} (${quote(f.why)}).` : `"${where}" reads as ${CATEGORY_LABEL[f.category]} (${quote(f.why)}).`;
          add(where, f.category, what, f.fix ? quote(f.fix, 200) : CATEGORY_FIX[f.category]);
        }
        level = maxLevel(level, v.level);
        if (!fits(v.level, input.contentLevel)) {
          add(
            where,
            "level",
            `"${where}" fits ${LEVEL_LABEL[v.level]}${v.levelWhy ? ` (${quote(v.levelWhy)})` : ""}, but the game is set to ${LEVEL_LABEL[input.contentLevel]}.`,
            `Set the game to ${LEVEL_LABEL[v.level]}, or tone it down.`,
          );
        }
      }
      return done();
    },
  };
}

/** What the buddy says about a result, in plain words. */
export function relay(r: PublishResult, max = 5): string {
  if (r.pass) {
    const extra = [
      ...(r.models ?? []).filter((m) => m.class === "B").map((m) => `Credit shown with the game: ${m.credit}`),
      ...(r.notes ?? []).map((n) => `Note: ${n}`),
    ];
    return ["All clear: the safety check passed, so it can go out.", ...extra.slice(0, max)].join("\n");
  }
  const lines = r.issues.slice(0, max).map((i, n) => `${n + 1}. ${i.message}`);
  const more = r.issues.length > max ? `\n…and ${r.issues.length - max} more like these.` : "";
  return `Not published yet. A few things to change first:\n${lines.join("\n")}${more}`;
}
