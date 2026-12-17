/**
 * T-30b: the one scrub a remix goes through, shared with the public export.
 *
 * `scrubRecipe` is the gallery's `scrubFile` (T-29), the function the export
 * applies to recipe files for anyone outside the party. It is imported, not
 * copied, so the remix snapshot and the public download hide the same things.
 */
import { git, gitRaw, isRecipe, type GameStore } from "../../gamestore/src/index.ts";
import { scrubFile } from "../../gallery/src/recipe.ts";

/** A recipe file as the public export writes it: text scrubbed of emails, keys and tokens; images as they are. */
export function scrubRecipe(_path: string, body: Buffer): Buffer {
  return scrubFile(body);
}

const COMMIT = /^[0-9a-f]{40,64}$/;

/**
 * The export guard for a remix (T-30b fix 2): any export of a game with
 * `remixOf` scrubs every recipe file at a path the remix started with (the
 * original's paths), even for the remix's own party. A remix made from a
 * snapshot never held the original's private data; this also covers remixes
 * made before T-30b, whose history started with the original's commits.
 * Undefined for a game that isn't a remix.
 */
export function remixExportGuard(store: GameStore, gameId: string, scrub: (path: string, body: Buffer) => Buffer = scrubRecipe): ((path: string, body: Buffer) => Buffer) | undefined {
  const r = store.meta(gameId).remixOf;
  if (!r) return undefined;
  let original: Set<string> | undefined;
  if (r.commit && COMMIT.test(r.commit)) {
    const repo = store.repoDir(gameId);
    if (gitRaw(["cat-file", "-e", `${r.commit}^{commit}`], { gitDir: repo, okCodes: [1, 128] }).code === 0) {
      original = new Set(git(["ls-tree", "-r", "-z", "--name-only", "--full-tree", r.commit], { gitDir: repo }).split("\0").filter(Boolean));
    }
  }
  // Without a readable remix point every recipe file is treated as the original's.
  return (path, body) => (isRecipe(path) && (!original || original.has(path)) ? scrub(path, body) : body);
}
