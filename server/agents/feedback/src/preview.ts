// Where a frozen version is played (T-16). The T-04 Cloudflare Pages deploy
// runs in CI with the repo's secrets; the party server has none, so the
// default is the local serve: a copy of the version's play page under the
// party server's /play/ path, which never changes after the freeze.
import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";

export interface PreviewInput {
  gameDir: string;
  slug: string;
  version: number;
  buildId: string;
}

export interface PreviewResult {
  /** Absolute URL, or a path on the party server. */
  playUrl: string;
  where: "local" | "pages";
}

export interface PreviewDeployer {
  deploy(input: PreviewInput): Promise<PreviewResult>;
  /** After a rollback: the live page becomes version n's page again (so the next freeze serves the right game). */
  restore?(input: { slug: string; version: number }): void;
}

/** Folder name of a frozen version's page: `<slug>--v<n>` next to the live `<slug>`. */
export const versionFolder = (slug: string, n: number) => `${slug}--v${n}`;

/** Copies `<playDir>/<slug>/` (what the build published) to `<playDir>/<slug>--v<n>/`. */
export class LocalPreview implements PreviewDeployer {
  constructor(private playDir: string) {}
  async deploy({ slug, version }: PreviewInput): Promise<PreviewResult> {
    const from = join(this.playDir, slug);
    if (!existsSync(from)) throw new Error(`nothing published for ${slug} yet (build the game first)`);
    const name = versionFolder(slug, version);
    const to = join(this.playDir, name);
    rmSync(to, { recursive: true, force: true });
    mkdirSync(to, { recursive: true });
    cpSync(from, to, { recursive: true });
    return { playUrl: `/play/${name}/`, where: "local" };
  }

  restore({ slug, version }: { slug: string; version: number }): void {
    const from = join(this.playDir, versionFolder(slug, version));
    if (!existsSync(from)) return;
    const to = join(this.playDir, slug);
    rmSync(to, { recursive: true, force: true });
    mkdirSync(to, { recursive: true });
    cpSync(from, to, { recursive: true });
  }
}
