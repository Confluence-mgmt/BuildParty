import type { GameTileProps } from "../ui";
import type { GameCard } from "../../net/gallery";
import { kitThumb } from "./kits";

/** A gallery card as a UI-1 GameTile: makers get one colour each, in the order the game credits them; no cover yet means its kit's thumbnail (UI-10). */
export function toTile(g: GameCard): GameTileProps {
  return {
    title: g.title,
    href: `/gallery/${encodeURIComponent(g.slug)}`,
    cover: g.coverUrl ?? kitThumb(g.kit),
    makers: g.makers.map((name, i) => ({ name, seatIndex: i })),
    loved: g.loved,
    friendsPlayed: g.friendsPlayed,
  };
}

/** The four gallery shelves (spec 4.10), built from one list; empty shelves are left out. */
export function shelves(games: GameCard[]): { id: string; title: string; games: GameCard[] }[] {
  const by = (f: (a: GameCard, b: GameCard) => number) => [...games].sort(f);
  return [
    { id: "friends", title: "Friends played", games: by((a, b) => (b.friendsPlayed ?? 0) - (a.friendsPlayed ?? 0) || b.plays - a.plays).filter((g) => (g.friendsPlayed ?? 0) > 0) },
    { id: "new", title: "New", games: by((a, b) => b.publishedAt - a.publishedAt) },
    { id: "multiplayer", title: "Multiplayer", games: games.filter((g) => g.multiplayer) },
    { id: "remix", title: "Remix-friendly", games: by((a, b) => b.remixes - a.remixes || b.plays - a.plays).filter((g) => g.remixes > 0) },
  ].filter((s) => s.games.length > 0);
}
