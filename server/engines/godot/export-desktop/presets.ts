/**
 * T-45: the server's own desktop export presets (decision 0045).
 *
 * Like the Web export (T-26d), a party's export_presets.cfg is party input
 * that Godot acts on with the server's rights (custom templates are unzipped
 * with no `..` check, export paths can point anywhere). A desktop export
 * never reads it: the scratch copy's file is replaced with
 * `serverDesktopPresets()`, which uses the stock pinned templates only.
 *
 * - Windows: x86_64, the .pck embedded in the .exe, no code signing, no
 *   rcedit resource changes (the server has no Windows tools), no console
 *   wrapper.
 * - Linux: x86_64, the .pck embedded in the executable.
 * - macOS: a universal .app (x86_64 + arm64), ad-hoc signed with Godot's
 *   built-in signer only (an arm64 Mac refuses a binary with no signature at
 *   all), not notarized: labelled "unsigned" everywhere a person sees it.
 *   Real signing needs an Apple developer account (docs/launch.md).
 */

/** Platforms a desktop export builds, in this order. */
export const DESKTOP_PLATFORMS = ["windows", "linux", "macos"] as const;
export type DesktopPlatform = (typeof DESKTOP_PLATFORMS)[number];

export interface PlatformInfo {
  id: DesktopPlatform;
  /** The preset name the server writes (Godot's `--export-release <name>`). */
  preset: string;
  /** Godot's platform name in export_presets.cfg. */
  godotPlatform: string;
  arch: "x86_64" | "universal";
  /** Signed by a real identity. False for all three until Mike's accounts exist. */
  signed: boolean;
  /** Shown to people. */
  label: string;
  /** One line for people, when there is a catch. */
  note?: string;
  /** The file or folder Godot writes, relative to the platform folder. */
  output(name: string): string;
}

export const PLATFORM_INFO: Readonly<Record<DesktopPlatform, PlatformInfo>> = {
  windows: {
    id: "windows",
    preset: "Windows Desktop",
    godotPlatform: "Windows Desktop",
    arch: "x86_64",
    signed: false,
    label: "Windows",
    output: (n) => `${n}.exe`,
  },
  linux: {
    id: "linux",
    preset: "Linux",
    godotPlatform: "Linux",
    arch: "x86_64",
    signed: false,
    label: "Linux",
    output: (n) => `${n}.x86_64`,
  },
  macos: {
    id: "macos",
    preset: "macOS",
    godotPlatform: "macOS",
    arch: "universal",
    signed: false,
    label: "macOS (unsigned)",
    note: "Not signed or notarized by Apple: right-click the app and choose Open the first time.",
    output: (n) => `${n}.app`,
  },
};

/** Never in a desktop build: the party's private files, test addons, tests. */
export const DESKTOP_EXCLUDED = [".buildparty/*", "addons/gut/*", "addons/buildparty_ci/*", "addons/bp_kit/ci_driver.gd", "tests/*", "build/*"];

export function isDesktopPlatform(p: string): p is DesktopPlatform {
  return (DESKTOP_PLATFORMS as readonly string[]).includes(p);
}

/**
 * A file name for the executable: letters, digits, `-` and `_` only, at most
 * 60 characters, never empty or a dot name. The game's id (a slug) usually
 * passes unchanged.
 */
export function safeName(s: string): string {
  const n = s
    .normalize("NFKD")
    .replace(/[^A-Za-z0-9_-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[-_]+|[-_]+$/g, "")
    .slice(0, 60);
  return n || "game";
}

/** The macOS bundle id (reverse DNS, letters, digits, dots and hyphens). */
export function bundleId(slug: string): string {
  const part = safeName(slug).replace(/_/g, "-").toLowerCase();
  return `games.buildparty.${part}`;
}

const q = (s: string) => JSON.stringify(s);

function presetHeader(i: number, p: PlatformInfo): string[] {
  return [
    `[preset.${i}]`,
    "",
    `name=${q(p.preset)}`,
    `platform=${q(p.godotPlatform)}`,
    "runnable=true",
    "dedicated_server=false",
    'custom_features=""',
    'export_filter="all_resources"',
    'include_filter=""',
    `exclude_filter=${q(DESKTOP_EXCLUDED.join(", "))}`,
    'export_path=""',
    'encryption_include_filters=""',
    'encryption_exclude_filters=""',
    "encrypt_pck=false",
    "encrypt_directory=false",
    "",
    `[preset.${i}.options]`,
    "",
    'custom_template/debug=""',
    'custom_template/release=""',
  ];
}

function presetOptions(p: PlatformInfo, slug: string): string[] {
  switch (p.id) {
    case "windows":
      return [
        "binary_format/embed_pck=true",
        'binary_format/architecture="x86_64"',
        "texture_format/s3tc_bptc=true",
        "texture_format/etc2_astc=false",
        "codesign/enable=false",
        "application/modify_resources=false",
        "application/export_console_wrapper=0",
        "application/export_d3d12=0",
      ];
    case "linux":
      return ["binary_format/embed_pck=true", 'binary_format/architecture="x86_64"', "texture_format/s3tc_bptc=true", "texture_format/etc2_astc=false"];
    case "macos":
      return [
        'binary_format/architecture="universal"',
        `application/bundle_identifier=${q(bundleId(slug))}`,
        // 1 = Godot's built-in signer, ad-hoc only (no identity). 0 would leave arm64 Macs unable to start it.
        "codesign/codesign=1",
        "notarization/notarization=0",
      ];
  }
}

/** The whole export_presets.cfg for a desktop export of `slug`. */
export function serverDesktopPresets(slug: string, platforms: readonly DesktopPlatform[] = DESKTOP_PLATFORMS): string {
  const lines = ["; Written by the BuildParty server (T-45) for this desktop export. The game's own export_presets.cfg is not used.", ""];
  platforms.forEach((id, i) => {
    const p = PLATFORM_INFO[id];
    lines.push(...presetHeader(i, p), ...presetOptions(p, slug), "");
  });
  return lines.join("\n");
}

const ETC2 = "textures/vram_compression/import_etc2_astc=true";

/**
 * project.godot with ETC2/ASTC texture import on (a universal or arm64 macOS
 * export refuses to run without it). Only for the scratch copy: the game's
 * own file is never changed. An existing setting in [rendering] is replaced.
 */
export function enableEtc2Astc(projectGodot: string): string {
  const lines = projectGodot.split(/\r?\n/);
  let section = "";
  let rendering = -1;
  const out: string[] = [];
  for (const line of lines) {
    const head = /^\s*\[([^\]]+)\]\s*$/.exec(line);
    if (head) {
      section = head[1]!.trim();
      out.push(line);
      if (section === "rendering" && rendering < 0) {
        rendering = out.length;
        out.push(ETC2);
      }
      continue;
    }
    if (section === "rendering" && /^\s*"?textures\/vram_compression\/import_etc2_astc"?\s*=/.test(line)) continue;
    out.push(line);
  }
  if (rendering < 0) out.push("", "[rendering]", "", ETC2, "");
  return out.join("\n");
}
