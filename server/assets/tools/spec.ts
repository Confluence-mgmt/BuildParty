// Tool specs for the worker and the Asset Scout (Claude tool-use JSON
// schema). Names follow Summer Engine's asset tools (search, get, import).
export const ASSET_TOOL_SPECS = [
  {
    name: "assets_search",
    description:
      "Search the free asset library (Kenney, Quaternius, Poly Haven, ambientCG: CC0 first) for sprites, 3D models, textures, sounds and fonts. Use before making or drawing anything. Returns ids, licence class (A remixable, B needs credit), formats and previews.",
    input_schema: {
      type: "object",
      properties: {
        query: { type: "string", description: "What you need in plain words, e.g. 'wooden crate', 'coin pickup sound', 'pixel grass tile'." },
        kind: { type: "string", enum: ["2d", "3d", "audio", "font", "texture"] },
        style: { type: "array", items: { type: "string" }, description: "Style tags that must match, e.g. ['pixel-art'] or ['low-poly']." },
        format: { type: "array", items: { type: "string" }, description: "Any of these file formats, e.g. ['glb']." },
        limit: { type: "integer", minimum: 1, maximum: 50 },
      },
      required: ["query"],
    },
  },
  {
    name: "assets_get",
    description: "Full card of one library asset: files, formats, licence (SPDX), author, credit line, size or poly count, sprite sheet frames.",
    input_schema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
  },
  {
    name: "assets_import",
    description:
      "Copy a library asset into this game under assets/library/<source>/<pack>/ with Godot import settings (GLB/glTF scenes, PNG textures, sprite sheets as SpriteFrames .tres, OGG/WAV audio) and record its licence and credit. Returns res:// paths to use in scenes and scripts. Private-only assets are refused for public or remixable games.",
    input_schema: {
      type: "object",
      properties: { id: { type: "string" }, format: { type: "string", description: "Optional: a format the asset has, default the best for Godot." } },
      required: ["id"],
    },
  },
  {
    name: "assets_recolour",
    description:
      "Recolour a library asset already imported into this game (UI-8 \"change these things\"): a deterministic palette remap for PNG sprites (pixels near each 'from' colour shift to its 'to' colour, shading kept) or new material base colours for GLB/glTF models. Writes a copy next to the original with its licence; returns its res:// path to use instead.",
    input_schema: {
      type: "object",
      properties: {
        id: { type: "string" },
        swaps: {
          type: "array",
          minItems: 1,
          maxItems: 6,
          items: { type: "object", properties: { from: { type: "string", description: "#rrggbb the asset uses now" }, to: { type: "string", description: "#rrggbb it becomes" } }, required: ["from", "to"] },
        },
      },
      required: ["id", "swaps"],
    },
  },
] as const;
