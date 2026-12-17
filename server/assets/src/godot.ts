// Godot import config for a generated image: a .import file next to it, as
// Godot 4's texture importer writes it, so the next `godot --import` (or the
// editor) imports it with 2D settings: lossless, no mipmaps, no 3D detection.
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { basename } from "node:path";

export function importedPath(resPath: string): string {
  const md5 = createHash("md5").update(resPath).digest("hex");
  return `res://.godot/imported/${basename(resPath)}-${md5}.ctex`;
}

export function importConfig(resPath: string): string {
  const dest = importedPath(resPath);
  return `[remap]

importer="texture"
type="CompressedTexture2D"
path="${dest}"
metadata={
"vram_texture": false
}

[deps]

source_file="${resPath}"
dest_files=["${dest}"]

[params]

compress/mode=0
compress/high_quality=false
compress/lossy_quality=0.7
compress/hdr_compression=1
compress/normal_map=0
compress/channel_pack=0
mipmaps/generate=false
mipmaps/limit=-1
roughness/mode=0
roughness/src_normal=""
process/fix_alpha_border=true
process/premult_alpha=false
process/normal_map_invert_y=false
process/hdr_as_srgb=false
process/hdr_clamp_exposure=false
process/size_limit=0
detect_3d/compress_to=0
`;
}

/** Writes <file>.import for the image at absFile, known to Godot as resPath. */
export function writeImport(absFile: string, resPath: string): string {
  const path = `${absFile}.import`;
  writeFileSync(path, importConfig(resPath));
  return path;
}
