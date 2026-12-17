// Godot 4 .import files for library assets, as Godot's own importers write
// them (missing params take Godot's defaults on the next `godot --import`):
// glTF/GLB native scene import, OBJ as a mesh, PNG as a 2D texture (lossless,
// no mipmaps), OGG Vorbis and WAV and MP3 audio, TTF/OTF fonts. A PNG sprite
// sheet also gets a SpriteFrames .tres cut into its frames.
import { createHash } from "node:crypto";
import { basename } from "node:path";
import { importConfig } from "../src/godot.ts";
import type { SheetInfo } from "../catalog/types.ts";

const md5 = (s: string) => createHash("md5").update(s).digest("hex");
const dest = (resPath: string, ext: string) => `res://.godot/imported/${basename(resPath)}-${md5(resPath)}.${ext}`;

function generic(importer: string, type: string, resPath: string, ext: string, params: string[], extra: string[] = []): string {
  const d = dest(resPath, ext);
  return [`[remap]`, ``, `importer="${importer}"`, ...extra, `type="${type}"`, `path="${d}"`, ``, `[deps]`, ``, `source_file="${resPath}"`, `dest_files=["${d}"]`, ``, `[params]`, ``, ...params, ``].join("\n");
}

/**
 * A 3D material map (Poly Haven, ambientCG): mipmaps on, lossless (so web
 * exports need no VRAM-compression setting), normal maps marked as such.
 */
export function materialImport(resPath: string): string {
  const name = resPath.split("/").pop()!.replace(/\.[^.]+$/, "");
  // A whole token: "rock_nor_gl_1k", "Bricks_NormalDX"; not "Minor_Color" or "nordic_forest".
  const m = name.match(/(^|[_\-.])(nor(_gl|_dx)?|normal(gl|dx)?)([_\-.]|$)/i);
  const dx = !!m && /dx/i.test(m[2]);
  return importConfig(resPath)
    .replace("mipmaps/generate=false", "mipmaps/generate=true")
    .replace("compress/normal_map=0", `compress/normal_map=${m ? 1 : 0}`)
    .replace("process/normal_map_invert_y=false", `process/normal_map_invert_y=${dx}`)
    .replace("detect_3d/compress_to=0", "detect_3d/compress_to=1");
}

/** The .import text for a file Godot loads by resPath, or undefined when Godot needs none (.bin). */
export function libraryImport(resPath: string, kind?: string): string | undefined {
  if (kind === "texture" && /\.(png|jpg|webp)$/i.test(resPath)) return materialImport(resPath);
  const e = resPath.split(".").pop()!.toLowerCase();
  switch (e) {
    case "glb":
    case "gltf":
      return generic("scene", "PackedScene", resPath, "scn", ["nodes/root_type=\"\"", "nodes/root_name=\"\"", "nodes/apply_root_scale=true", "nodes/root_scale=1.0", "meshes/ensure_tangents=true", "meshes/generate_lods=true", "animation/import=true", "animation/fps=30", "import_script/path=\"\"", "_subresources={}", "gltf/embedded_image_handling=1"], ["importer_version=1"]);
    case "obj":
      return generic("wavefront_obj", "Mesh", resPath, "mesh", ["generate_tangents=true", "scale_mesh=Vector3(1, 1, 1)", "offset_mesh=Vector3(0, 0, 0)", "optimize_mesh=true", "force_disable_mesh_compression=false"]);
    case "png":
    case "jpg":
    case "webp":
      return importConfig(resPath);
    case "ogg":
      return generic("oggvorbisstr", "AudioStreamOggVorbis", resPath, "oggvorbisstr", ["loop=false", "loop_offset=0", "bpm=0", "beat_count=0", "bar_beats=4"]);
    case "mp3":
      return generic("mp3", "AudioStreamMP3", resPath, "mp3str", ["loop=false", "loop_offset=0", "bpm=0", "beat_count=0", "bar_beats=4"]);
    case "wav":
      return generic("wav", "AudioStreamWAV", resPath, "sample", ["force/8_bit=false", "force/mono=false", "force/max_rate=false", "force/max_rate_hz=44100", "edit/trim=false", "edit/normalize=false", "edit/loop_mode=0", "edit/loop_begin=0", "edit/loop_end=-1", "compress/mode=0"]);
    case "ttf":
    case "otf":
      return generic("font_data_dynamic", "FontFile", resPath, "fontdata", ["antialiasing=1", "generate_mipmaps=false", "multichannel_signed_distance_field=false", "hinting=1", "subpixel_positioning=1", "oversampling=0.0", "fallbacks=[]", "Compress=null", "preload=[]", "language_support={}", "script_support={}", "opentype_features={}"]);
    default:
      return undefined;
  }
}

/** A SpriteFrames resource with one "default" animation over every frame of the sheet. */
export function spriteFrames(textureRes: string, s: SheetInfo, sheetWidth: number): string {
  const cols = Math.max(1, Math.floor(sheetWidth / s.frameWidth));
  const subs: string[] = [];
  const refs: string[] = [];
  for (let i = 0; i < s.frames; i++) {
    const x = (i % cols) * s.frameWidth;
    const y = Math.floor(i / cols) * s.frameHeight;
    subs.push(`[sub_resource type="AtlasTexture" id="AtlasTexture_${i}"]\natlas = ExtResource("1_sheet")\nregion = Rect2(${x}, ${y}, ${s.frameWidth}, ${s.frameHeight})\n`);
    refs.push(`{\n"duration": 1.0,\n"texture": SubResource("AtlasTexture_${i}")\n}`);
  }
  return `[gd_resource type="SpriteFrames" load_steps=${s.frames + 2} format=3]

[ext_resource type="Texture2D" path="${textureRes}" id="1_sheet"]

${subs.join("\n")}
[resource]
animations = [{
"frames": [${refs.join(", ")}],
"loop": true,
"name": &"default",
"speed": ${s.fps.toFixed(1)}
}]
`;
}
