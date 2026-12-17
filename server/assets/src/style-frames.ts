// Real style frames for the Art Director's style vote (fills T-14's
// StyleFrameProvider extension point): one image per style option, through
// the router (placeholder without keys), saved under .buildparty/style-frames/
// and handed back with a URL the Board's image cards can show.
import { basename } from "node:path";
import type { StyleFrame, StyleFrameContext, StyleFrameProvider, StyleOption } from "../../agents/producer/src/art-director.ts";
import { AssetRouter, type GenerateResult } from "./router.ts";
import type { Style } from "./types.ts";

export interface StyleFramesOptions {
  router: AssetRouter;
  /**
   * Turns a saved frame into the URL the web client loads. Default:
   * BP_ASSET_BASE_URL (or http://localhost:2567/game-files/<game folder>/)
   * plus the file's path in the game folder. T-15 serves that route.
   */
  urlFor?: (frame: GenerateResult) => string;
  gameDir: string;
}

export function optionStyle(o: StyleOption): Style {
  return { name: o.label, look: o.look, palette: o.palette, shapes: o.shapes, do: o.do, dont: o.dont };
}

export function defaultBaseUrl(gameDir: string): string {
  const base = process.env.BP_ASSET_BASE_URL ?? `http://localhost:2567/game-files/${basename(gameDir)}/`;
  return base.endsWith("/") ? base : `${base}/`;
}

export class AssetStyleFrames implements StyleFrameProvider {
  /** Every frame made, for logs and tests. */
  made: GenerateResult[] = [];

  constructor(private o: StyleFramesOptions) {}

  async frames(options: StyleOption[], ctx?: StyleFrameContext): Promise<StyleFrame[]> {
    const urlFor = this.o.urlFor ?? ((f: GenerateResult) => new URL(f.file, defaultBaseUrl(this.o.gameDir)).href);
    const subject = ctx?.pitch?.trim() || "the game's main scene";
    const made = await Promise.all(
      options.map((opt) =>
        this.o.router.generate({
          kind: "style-frame",
          prompt: `${subject}${ctx?.tone ? ` (tone: ${ctx.tone})` : ""}`,
          styleBible: optionStyle(opt),
          name: `style-${opt.id}`,
        }),
      ),
    );
    this.made.push(...made);
    return made.map((f, i) => ({
      optionId: options[i].id,
      url: urlFor(f),
      alt: `Style ${String.fromCharCode(97 + i)}: ${options[i].label}`,
      file: f.file,
      provider: f.provider,
    }));
  }
}
