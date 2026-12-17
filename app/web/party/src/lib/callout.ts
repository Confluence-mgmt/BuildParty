import type { CalloutChip, CalloutRequest, PartyGame } from "@buildparty/protocol";
import { isWorldWindow, worldSocketUrl } from "./world";

/**
 * T-21: what the game's call-out picker (games/_shared/callout) sends to the
 * page around it: the thing's bp_id, files, world position, where on screen
 * (marker, 0 to 1) and a JPEG screenshot. The sheet adds words and chips.
 */
export interface GameCallout {
  type: "bp-callout";
  v: 1;
  game?: string;
  /** The party world's server URL from the game's page link: which party's world sent it. */
  world?: string;
  objectId?: string;
  label?: string;
  scene?: string;
  script?: string;
  pos?: { x: number; y: number; z: number };
  marker?: { x: number; y: number };
  screenshot?: string;
}

export const CHIPS: { id: CalloutChip; label: string }[] = [
  { id: "too-fast", label: "Too fast" },
  { id: "wrong-color", label: "Wrong color" },
  { id: "too-big", label: "Too big" },
  { id: "broken", label: "Broken" },
];

const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const str = (v: unknown, max: number): v is string => typeof v === "string" && v.length > 0 && v.length <= max;
const SHOT = /^data:image\/(jpeg|png);base64,[A-Za-z0-9+/=]+$/;

/** A call-out message from the game, checked field by field (anything else is dropped). */
export function readGameCallout(data: unknown): GameCallout | undefined {
  if (!data || typeof data !== "object") return undefined;
  const d = data as Record<string, unknown>;
  if (d.type !== "bp-callout" || d.v !== 1) return undefined;
  const out: GameCallout = { type: "bp-callout", v: 1 };
  if (str(d.game, 200)) out.game = d.game;
  if (str(d.world, 2048)) out.world = d.world;
  if (str(d.objectId, 256)) out.objectId = d.objectId;
  if (str(d.label, 200)) out.label = d.label;
  if (str(d.scene, 512)) out.scene = d.scene;
  if (str(d.script, 512)) out.script = d.script;
  const p = d.pos as Record<string, unknown> | undefined;
  if (p && num(p.x) && num(p.y) && num(p.z)) out.pos = { x: p.x, y: p.y, z: p.z };
  const m = d.marker as Record<string, unknown> | undefined;
  if (m && num(m.x) && num(m.y)) out.marker = { x: Math.min(1, Math.max(0, m.x)), y: Math.min(1, Math.max(0, m.y)) };
  if (typeof d.screenshot === "string" && d.screenshot.length <= 1_400_000 && SHOT.test(d.screenshot)) out.screenshot = d.screenshot;
  return out;
}

/** `res://kit/a.tscn` to the protocol's game-relative `kit/a.tscn`. */
function gameFile(p?: string): string | undefined {
  if (!p) return undefined;
  const bare = p.replace(/^res:\/\//, "").replace(/^\/+/, "");
  return bare && !bare.split("/").includes("..") ? bare : undefined;
}

/**
 * True when a call-out came from this party's world. The web picker names its
 * world (the `server` from its page link); one that names another party's world
 * is dropped. Desktop builds name none and are taken. This filters honest games
 * only: any script on this origin can post anything (see decision 0021).
 */
type GameLike = Pick<PartyGame, "url"> | null | undefined;
export function calloutIsOurs(c: GameCallout, game: GameLike | readonly GameLike[], page: Pick<Location, "protocol" | "host">): boolean {
  if (!c.world) return true;
  // T-26b: the party's current world, or one it ran a moment ago (view.game is briefly empty or
  // replaced while a world restarts after a live change, and the friend's tab still names it).
  const games = (Array.isArray(game) ? game : [game]) as readonly GameLike[];
  return games.some((g) => !!g?.url && c.world === worldSocketUrl(g, page));
}

/** T-26b: call-outs dropped as "not from this party's world", counted (window.__bpCalloutDrops) and logged, never silent. */
export interface CalloutDrops {
  count: number;
  last?: { world?: string; objectId?: string; at: number };
}

export function noteCalloutDrop(c: GameCallout, win: Window = window): void {
  const w = win as unknown as { __bpCalloutDrops?: CalloutDrops };
  const drops = (w.__bpCalloutDrops ??= { count: 0 });
  drops.count++;
  drops.last = { world: c.world, objectId: c.objectId, at: Date.now() };
  console.warn(`[callout] dropped a call-out that names another world (${c.world ?? "none"}): ${drops.count} so far`);
}

/** The POST body: the game's pointer plus the caller's words and chips. */
export function calloutRequest(c: GameCallout, text: string, chips: CalloutChip[]): CalloutRequest {
  const scene = gameFile(c.scene);
  const script = gameFile(c.script);
  return {
    text: text.trim().slice(0, 4000),
    chips,
    ...(c.objectId ? { objectId: c.objectId } : {}),
    ...(c.label ? { label: c.label } : {}),
    ...(scene ? { scene } : {}),
    ...(script ? { script } : {}),
    ...(c.pos ? { pos: c.pos } : {}),
    ...(c.marker ? { marker: c.marker } : {}),
    ...(c.screenshot ? { screenshot: c.screenshot } : {}),
  };
}

/** A readable name for the thing: `enemy_12` is "enemy", `coin_12_5` is "coin". */
export function thingName(c: Pick<GameCallout, "objectId" | "label">): string {
  const raw = (c.objectId || c.label || "").trim();
  const words = raw
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .split(/[_\s-]+/)
    .filter((w) => w && !/^\d+$/.test(w))
    .join(" ")
    .toLowerCase();
  return words || "this spot";
}

/** A frame of this page, or a world tab it opened (src/lib/world.ts openWorld). */
function fromOurWorld(source: MessageEventSource | null, win: Window): boolean {
  if (!source) return false;
  if (isWorldWindow(source)) return true;
  for (const f of Array.from(win.document.querySelectorAll("iframe"))) if (f.contentWindow === source) return true;
  return false;
}

/**
 * Calls `on` for every call-out the game sends: from a "Play here" frame
 * (postMessage: same origin, or T-26d a sandboxed frame or world tab of ours), from this window, or from a game tab of
 * the same site (BroadcastChannel "bp-callout"). Returns a stop function.
 */
export function listenForCallouts(
  on: (c: GameCallout) => void,
  win: Window = window,
  ours: (c: GameCallout) => boolean = () => true,
  onDrop: (c: GameCallout) => void = (c) => noteCalloutDrop(c, win),
): () => void {
  const take = (data: unknown) => {
    const c = readGameCallout(data);
    if (!c) return;
    if (ours(c)) on(c);
    else onDrop(c);
  };
  const onMessage = (e: MessageEvent) => {
    // T-26d: builds are sandboxed (opaque origin "null"): only from a world tab this page opened or a frame of
    // this page; any other "null" sender (some other site's sandboxed frame) is not a world of ours.
    if (e.origin !== win.location.origin && !(e.origin === "null" && fromOurWorld(e.source, win))) return;
    take(e.data);
  };
  win.addEventListener("message", onMessage);
  let channel: BroadcastChannel | undefined;
  if (typeof BroadcastChannel !== "undefined") {
    channel = new BroadcastChannel("bp-callout");
    channel.onmessage = (e) => take(e.data);
  }
  return () => {
    win.removeEventListener("message", onMessage);
    channel?.close();
  };
}
