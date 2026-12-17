// Text art styles (image style frames come in M2). Each style seeds the style
// bible: palette, shapes, references in our own words, do and don't.
import type { Dim } from "./kits.ts";

export interface ArtStyle {
  id: string;
  dim: Dim;
  label: string;
  palette: { hex: string; role: string }[];
  shapes: string[];
  references: string[];
  do: string[];
  dont: string[];
}

export const ART_STYLES: ArtStyle[] = [
  {
    id: "pixel", dim: "2d", label: "Chunky pixel art, 16x16 tiles, small bright palette",
    palette: [
      { hex: "#1B1B2F", role: "background and outlines" }, { hex: "#F2F2F2", role: "text and highlights" },
      { hex: "#4CB944", role: "ground and safe things" }, { hex: "#FFC93C", role: "player and pickups" }, { hex: "#E84855", role: "danger and enemies" },
    ],
    shapes: ["16x16 tiles on a strict grid", "Round, chunky characters two tiles tall", "Square platforms with a lighter top edge"],
    references: ["Late-80s handheld sprites", "Arcade cabinet marquee colours", "Wrapping-paper pattern simplicity"],
    do: ["Keep every sprite on the pixel grid", "Use the danger colour only for things that hurt", "Make the player the brightest thing on screen"],
    dont: ["No smooth gradients or blur", "No more than five colours in one sprite", "No text smaller than 8 pixels tall"],
  },
  {
    id: "flat", dim: "2d", label: "Flat vector shapes with a bold outline",
    palette: [
      { hex: "#2B2D42", role: "outlines and shadows" }, { hex: "#EDF2F4", role: "sky and background" },
      { hex: "#8D99AE", role: "terrain" }, { hex: "#FFB703", role: "player and pickups" }, { hex: "#EF233C", role: "danger and enemies" },
    ],
    shapes: ["Simple geometric shapes: circles, rounded rectangles, triangles", "One 3px dark outline on every object", "Big readable silhouettes"],
    references: ["Paper cut-out animation", "Modern flat icon sets", "Bold transit-map colours"],
    do: ["One outline weight everywhere", "Flat fills with at most one shade", "Leave empty space around the action"],
    dont: ["No textures or noise", "No thin lines that vanish on phones", "No colour that is not in the palette"],
  },
  {
    id: "ink", dim: "2d", label: "Hand-drawn ink lines on paper, two accent colors",
    palette: [
      { hex: "#F4EBD9", role: "paper background" }, { hex: "#1C1C1C", role: "ink lines" },
      { hex: "#7A7A7A", role: "shading hatches" }, { hex: "#C1121F", role: "danger and accent" }, { hex: "#3A86FF", role: "player and goals" },
    ],
    shapes: ["Wobbly hand-drawn outlines", "Cross-hatching for shade", "Characters as simple ink figures"],
    references: ["Sketchbook doodles", "Woodcut prints", "Ink-on-paper comic strips"],
    do: ["Keep the paper texture behind everything", "Only the two accents get colour", "Let lines wobble a little"],
    dont: ["No full-colour fills", "No glossy or shiny surfaces", "No pure white backgrounds"],
  },
  {
    id: "lowpoly", dim: "3d", label: "Low-poly flat-shaded, bright toy colors",
    palette: [
      { hex: "#87CEEB", role: "sky" }, { hex: "#6AB04C", role: "ground" },
      { hex: "#F9CA24", role: "player and pickups" }, { hex: "#EB4D4B", role: "danger and enemies" }, { hex: "#30336B", role: "shadows and fog" },
    ],
    shapes: ["Under 500 triangles per object", "Flat-shaded faces, no smoothing", "Chunky, toy-like proportions"],
    references: ["Wooden toy sets", "Papercraft models", "Children's picture-book landscapes"],
    do: ["One flat colour per face", "Soft fog to hide the far edge", "Exaggerate the size of important things"],
    dont: ["No realistic textures", "No tiny details the camera can't see", "No more than three light sources"],
  },
  {
    id: "retro", dim: "3d", label: "Chunky retro polygons with dithered, moody light",
    palette: [
      { hex: "#0D0D0D", role: "darkness" }, { hex: "#3D2C2E", role: "walls" },
      { hex: "#8C5E58", role: "floors" }, { hex: "#E0A458", role: "light and pickups" }, { hex: "#B3001B", role: "danger and enemies" },
    ],
    shapes: ["Low-resolution textures (64x64)", "Boxy rooms with thick walls", "Vertex-snapped, slightly wobbly models"],
    references: ["Late-90s console 3D", "Old horror film posters", "Torch-lit cellars"],
    do: ["Use dithering instead of smooth gradients", "Keep light sources few and warm", "Let darkness frame the play area"],
    dont: ["No high-resolution textures", "No bloom or lens flares", "No bright pastels"],
  },
  {
    id: "clay", dim: "3d", label: "Soft rounded shapes with a pastel clay look",
    palette: [
      { hex: "#FFF1E6", role: "background" }, { hex: "#FDE2E4", role: "ground" },
      { hex: "#CDB4DB", role: "props" }, { hex: "#A2D2FF", role: "player and goals" }, { hex: "#FF8FAB", role: "danger and enemies" },
    ],
    shapes: ["Rounded, squashy forms", "Thick bevels on every edge", "Slightly lumpy surfaces"],
    references: ["Stop-motion clay figures", "Pastel kitchen ceramics", "Soft plush toys"],
    do: ["Round every corner", "Use soft, warm lighting", "Squash and stretch on jumps and hits"],
    dont: ["No sharp edges", "No dark, saturated colours", "No metallic materials"],
  },
];

export function stylesFor(dim: Dim): ArtStyle[] {
  return ART_STYLES.filter((s) => s.dim === dim);
}

export function styleById(id: string): ArtStyle | undefined {
  return ART_STYLES.find((s) => s.id === id);
}

/** The preset closest to a free-text art phrase (for the palette and rules). */
export function nearestStyle(text: string, dim: Dim): ArtStyle {
  const t = text.toLowerCase();
  const pick = (id: string) => styleById(id)!;
  if (/pixel|8-?bit|16-?bit|sprite/.test(t)) return pick("pixel");
  if (/ink|sketch|hand[- ]?drawn|pencil|paper|doodle/.test(t)) return pick("ink");
  if (/retro|ps1|dither|dark|moody|horror|gritty/.test(t)) return dim === "3d" ? pick("retro") : pick("ink");
  if (/clay|pastel|soft|plush|cute/.test(t)) return dim === "3d" ? pick("clay") : pick("flat");
  if (/low[- ]?poly|toy/.test(t)) return pick("lowpoly");
  return stylesFor(dim)[0];
}
