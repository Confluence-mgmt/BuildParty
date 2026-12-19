// UI-8: the mock party server's free library (the real routes are
// server/app/src/library.ts over T-52's catalog). A small fixed set of free
// assets with drawn SVG previews, the same filters (kind, style, licence),
// a word search, pin to the Board and "change these things".
import type { Express } from "express";
import type { CardLink } from "@buildparty/protocol";

export interface MockAsset {
  id: string;
  name: string;
  pack: string;
  source: string;
  kind: "2d" | "3d" | "audio" | "font" | "texture";
  tags: string[];
  styleTags: string[];
  licenceClass: "A" | "B";
  spdx: string;
  author: string;
  credit: string;
  pageUrl: string;
  formats: string[];
  preview: boolean;
  picture: boolean;
  recolourable: boolean;
  triangles?: number;
  /** Colours a recolour can change. */
  colours: { hex: string; share: number; material?: string }[];
  /** How the preview is drawn. */
  shape: "knight" | "slime" | "crate" | "barrel" | "hero" | "coin" | "tile" | "lantern" | "bricks" | "none";
}

const k = (pack: string, name: string, kind: MockAsset["kind"], style: string[], shape: MockAsset["shape"], colours: MockAsset["colours"], extra: Partial<MockAsset> = {}): MockAsset => ({
  id: `kenney/${pack}/${name.toLowerCase().replace(/\s+/g, "-")}`,
  name,
  pack,
  source: "kenney",
  kind,
  tags: [name.toLowerCase(), ...(extra.tags ?? [])],
  styleTags: style,
  licenceClass: "A",
  spdx: "CC0-1.0",
  author: "Kenney",
  credit: `"${name}" by Kenney (kenney.nl), CC0-1.0`,
  pageUrl: `https://kenney.nl/assets/${pack}`,
  formats: kind === "3d" ? ["glb"] : kind === "audio" ? ["ogg"] : ["png"],
  preview: shape !== "none",
  picture: kind === "2d" || kind === "texture",
  recolourable: kind === "2d" || kind === "3d",
  colours,
  shape,
  ...extra,
});

export const MOCK_ASSETS: MockAsset[] = [
  k("mini-characters", "Knight", "3d", ["low-poly"], "knight", [{ hex: "#9aa7b8", share: 0.5, material: "armour" }, { hex: "#c0392b", share: 0.25, material: "cape" }, { hex: "#f1c27d", share: 0.25, material: "skin" }], { triangles: 820, tags: ["character", "hero", "player"] }),
  { ...k("monsters", "Slime", "3d", ["low-poly"], "slime", [{ hex: "#5fd068", share: 1, material: "body" }], { triangles: 310, tags: ["monster", "enemy"] }), id: "quaternius/monsters/slime", source: "quaternius", author: "Quaternius", credit: '"Slime" by Quaternius, CC0-1.0', pageUrl: "https://quaternius.com/packs/ultimatemonsters.html" },
  k("mini-dungeon", "Crate", "3d", ["low-poly"], "crate", [{ hex: "#b07a43", share: 0.7, material: "wood" }, { hex: "#6e4a2a", share: 0.3, material: "trim" }], { triangles: 96, tags: ["box", "prop"] }),
  k("mini-dungeon", "Barrel", "3d", ["low-poly"], "barrel", [{ hex: "#a0663a", share: 0.8, material: "wood" }, { hex: "#7d7d7d", share: 0.2, material: "metal" }], { triangles: 180, tags: ["prop"] }),
  k("pixel-platformer", "Hero", "2d", ["pixel-art"], "hero", [{ hex: "#3b82f6", share: 0.5 }, { hex: "#fcd34d", share: 0.3 }, { hex: "#1f2937", share: 0.2 }], { tags: ["character", "player"] }),
  k("pixel-platformer", "Coin", "2d", ["pixel-art"], "coin", [{ hex: "#facc15", share: 0.8 }, { hex: "#b45309", share: 0.2 }], { tags: ["pickup"] }),
  k("pixel-platformer", "Grass tile", "2d", ["pixel-art"], "tile", [{ hex: "#4ade80", share: 0.4 }, { hex: "#92400e", share: 0.6 }], { tags: ["ground", "tile"] }),
  {
    ...k("cc-by-pack", "Lantern", "2d", ["flat"], "lantern", [{ hex: "#f59e0b", share: 0.6 }, { hex: "#374151", share: 0.4 }]),
    id: "community/cc-by-pack/lantern",
    source: "community",
    licenceClass: "B",
    spdx: "CC-BY-4.0",
    author: "Sam Painter",
    credit: '"Lantern" by Sam Painter, https://example.org/cc-by-pack, CC-BY-4.0',
    pageUrl: "https://example.org/cc-by-pack",
  },
  { ...k("bricks", "Bricks", "texture", ["realistic"], "bricks", [], { recolourable: false }), id: "ambientcg/bricks090/bricks090", source: "ambientcg", author: "ambientCG", credit: '"Bricks090" by ambientCG, CC0-1.0', pageUrl: "https://ambientcg.com/view?id=Bricks090", recolourable: false },
  { ...k("interface-sounds", "Jump", "audio", [], "none", [], { recolourable: false }), recolourable: false },
];

const SHAPES: Record<MockAsset["shape"], (c: string[]) => string> = {
  knight: (c) => `<rect x="70" y="60" width="60" height="70" rx="10" fill="${c[0]}"/><circle cx="100" cy="45" r="22" fill="${c[2]}"/><rect x="78" y="26" width="44" height="20" rx="6" fill="${c[0]}"/><path d="M70 70 L40 135 L70 130Z" fill="${c[1]}"/><rect x="132" y="50" width="8" height="70" fill="#d1d5db"/>`,
  slime: (c) => `<path d="M40 130 Q40 60 100 55 Q160 60 160 130Z" fill="${c[0]}"/><circle cx="82" cy="95" r="8" fill="#111"/><circle cx="118" cy="95" r="8" fill="#111"/>`,
  crate: (c) => `<rect x="55" y="45" width="90" height="90" fill="${c[0]}" stroke="${c[1]}" stroke-width="8"/><path d="M55 45 L145 135 M145 45 L55 135" stroke="${c[1]}" stroke-width="8"/>`,
  barrel: (c) => `<ellipse cx="100" cy="90" rx="42" ry="50" fill="${c[0]}"/><rect x="58" y="62" width="84" height="7" fill="${c[1]}"/><rect x="58" y="110" width="84" height="7" fill="${c[1]}"/>`,
  hero: (c) => `<rect x="80" y="40" width="40" height="30" fill="${c[1]}"/><rect x="75" y="70" width="50" height="45" fill="${c[0]}"/><rect x="80" y="115" width="15" height="20" fill="${c[2]}"/><rect x="105" y="115" width="15" height="20" fill="${c[2]}"/><rect x="88" y="50" width="6" height="6" fill="${c[2]}"/><rect x="106" y="50" width="6" height="6" fill="${c[2]}"/>`,
  coin: (c) => `<circle cx="100" cy="90" r="40" fill="${c[0]}" stroke="${c[1]}" stroke-width="8"/><rect x="94" y="66" width="12" height="48" fill="${c[1]}"/>`,
  tile: (c) => `<rect x="50" y="50" width="100" height="80" fill="${c[1]}"/><rect x="50" y="50" width="100" height="22" fill="${c[0]}"/>`,
  lantern: (c) => `<rect x="80" y="55" width="40" height="60" rx="6" fill="${c[0]}"/><rect x="76" y="45" width="48" height="12" fill="${c[1]}"/><rect x="76" y="113" width="48" height="12" fill="${c[1]}"/><path d="M90 45 Q100 25 110 45" stroke="${c[1]}" stroke-width="5" fill="none"/>`,
  bricks: () => `${[0, 1, 2, 3].map((r) => `<rect x="${r % 2 ? 30 : 50}" y="${40 + r * 26}" width="60" height="22" fill="#b4533c"/><rect x="${r % 2 ? 94 : 114}" y="${40 + r * 26}" width="60" height="22" fill="#a1452f"/>`).join("")}`,
  none: () => "",
};

export function previewSvg(a: MockAsset): string {
  const c = a.colours.map((x) => x.hex);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 180" width="200" height="180"><rect width="200" height="180" fill="#2a2540"/><rect y="135" width="200" height="45" fill="#3a3358"/>${SHAPES[a.shape](c)}</svg>`;
}

function item(a: MockAsset) {
  const { colours: _c, shape: _s, ...rest } = a;
  return rest;
}

export function mockBrowse(q: Record<string, unknown>) {
  const s = (v: unknown) => (typeof v === "string" ? v.trim().toLowerCase() : "");
  const words = s(q.q).split(/\s+/).filter(Boolean);
  const kind = s(q.kind);
  const style = s(q.style);
  const cc0 = s(q.licence) === "a";
  const hits = MOCK_ASSETS.filter(
    (a) =>
      (!kind || a.kind === kind) &&
      (!style || a.styleTags.includes(style)) &&
      (!cc0 || a.licenceClass === "A") &&
      words.every((w) => `${a.name} ${a.pack} ${a.tags.join(" ")} ${a.styleTags.join(" ")}`.toLowerCase().includes(w.replace(/s$/, ""))),
  );
  const offset = Math.max(0, Number(s(q.offset)) || 0);
  const count = <K extends string>(keys: K[]) => [...keys.reduce((m, x) => m.set(x, (m.get(x) ?? 0) + 1), new Map<K, number>())].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return {
    items: hits.slice(offset, offset + 24).map(item),
    total: hits.length,
    facets: {
      kinds: count(MOCK_ASSETS.map((a) => a.kind)).map(([kind, n]) => ({ kind, n })),
      styles: count(MOCK_ASSETS.flatMap((a) => a.styleTags)).map(([tag, n]) => ({ tag, n })),
      licences: count(MOCK_ASSETS.map((a) => a.licenceClass)).map(([licence, n]) => ({ licence, n })),
    },
    editAvailable: false,
  };
}

export interface MockLibraryRoom {
  hostToken: string;
  hostMemberId: string;
  memberTokens: Map<string, string>;
  board: { party: { gameSlug?: string }; cards: { id: string; kind: string; links?: CardLink[] }[] };
  libraryCard(memberId: string, card: { kind: "asset" | "idea"; title: string; oneLine: string; links: CardLink[]; imageUrl?: string }): { ok: true; cardId: string } | { ok: false; error: string };
  libraryTask(memberId: string, text: string, label: string): void;
}

/** The mock's /parties/:id/library routes and /library/preview. */
export function mountMockLibrary(app: Express, room: (partyId: string) => MockLibraryRoom | undefined): void {
  const seat = (req: { params: Record<string, string | undefined>; get(h: string): string | undefined }) => {
    const r = room(req.params.id!);
    if (!r) return undefined;
    const auth = (req.get("authorization") ?? "").replace(/^Bearer /, "");
    const memberId = auth === r.hostToken ? r.hostMemberId : r.memberTokens.get(auth);
    return memberId ? { r, memberId } : undefined;
  };
  const byId = (id: unknown) => MOCK_ASSETS.find((a) => a.id === id);
  app.get("/parties/:id/library", (req, res) => {
    if (!seat(req)) return void res.status(403).json({ error: "member token required" });
    res.json(mockBrowse(req.query as Record<string, unknown>));
  });
  app.get("/parties/:id/library/item", (req, res) => {
    if (!seat(req)) return void res.status(403).json({ error: "member token required" });
    const a = byId(req.query.id);
    if (!a) return void res.status(404).json({ error: "no such asset in the free library" });
    res.json({ item: item(a), colours: a.colours, editAvailable: false });
  });
  app.get("/library/preview", (req, res) => {
    const a = byId(req.query.id);
    if (!a || !a.preview) return void res.status(404).end();
    res.type("image/svg+xml").send(previewSvg(a));
  });
  app.post("/parties/:id/library/pin", (req, res) => {
    const s = seat(req);
    if (!s) return void res.status(403).json({ error: "member token required" });
    const a = byId((req as unknown as { body: { id?: string } }).body.id);
    if (!a) return void res.status(404).json({ error: "no such asset in the free library" });
    const old = s.r.board.cards.find((c) => c.kind === "asset" && c.links?.some((l) => l.kind === "asset" && l.value === a.id));
    if (old) return void res.json({ cardId: old.id, already: true });
    const origin = `${req.protocol}://${req.get("host")}`;
    const kind = a.kind === "3d" ? "3D model" : a.kind === "2d" ? "sprite" : a.kind;
    const r = s.r.libraryCard(s.memberId, {
      kind: "asset",
      title: a.name,
      oneLine: `Start from this ${kind}: ${a.name} from ${a.pack} by ${a.author}, ${a.licenceClass === "A" ? "free to remix (CC0)" : `free with credit (${a.spdx})`}.`,
      links: [
        { kind: "asset", value: a.id },
        { kind: "url", value: a.pageUrl },
      ],
      ...(a.preview ? { imageUrl: `${origin}/library/preview?id=${encodeURIComponent(a.id)}` } : {}),
    });
    if (!r.ok) return void res.status(409).json({ error: r.error });
    res.status(201).json({ cardId: r.cardId });
  });
  app.post("/parties/:id/library/change", (req, res) => {
    const s = seat(req);
    if (!s) return void res.status(403).json({ error: "member token required" });
    const body = (req as unknown as { body: { id?: string; change?: { type?: string; swaps?: { from: string; to: string }[]; to?: string }; note?: string } }).body;
    const a = byId(body.id);
    if (!a) return void res.status(404).json({ error: "no such asset in the free library" });
    const c = body.change ?? {};
    let task: string;
    if (c.type === "recolour" && a.recolourable && c.swaps?.length) task = `Change the look of ${a.name} (library asset ${a.id}): recolour it ${c.swaps.map((x) => `${x.from} to ${x.to}`).join(", ")}.`;
    else if (c.type === "swap" && byId(c.to) && c.to !== a.id) task = `Swap ${a.name} (library asset ${a.id}) for ${byId(c.to)!.name} (library asset ${c.to}).`;
    else if (c.type === "edit") return void res.status(400).json({ error: "edits from a reference need an image generation key, and this party has none: recolour or swap it instead", code: "bad-change" });
    else return void res.status(400).json({ error: "pick a change: recolour or swap", code: "bad-change" });
    if (body.note) task += ` Friend's note: ${String(body.note).slice(0, 300)}.`;
    if (s.r.board.party.gameSlug) {
      s.r.libraryTask(s.memberId, task, a.name);
      return void res.status(202).json({ where: "task", task });
    }
    const pinned = s.r.board.cards.find((x) => x.kind === "asset" && x.links?.some((l) => l.kind === "asset" && l.value === a.id));
    const r = s.r.libraryCard(s.memberId, {
      kind: "idea",
      title: `${c.type === "recolour" ? "Recolour" : "Swap"} ${a.name}`,
      oneLine: task.slice(0, 280),
      links: [{ kind: "asset", value: a.id }, ...(pinned ? [{ kind: "card" as const, value: pinned.id }] : [])],
    });
    if (!r.ok) return void res.status(409).json({ error: r.error });
    res.status(201).json({ where: "board", cardId: r.cardId, task });
  });
}
