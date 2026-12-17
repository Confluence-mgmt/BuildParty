import type { PartyGame } from "@buildparty/protocol";

/** The game server's WebSocket URL: a same-origin path gets the ws or wss scheme to match the page (T-22). */
export function worldSocketUrl(game: Pick<PartyGame, "url">, page: Pick<Location, "protocol" | "host">): string {
  if (/^wss?:\/\//.test(game.url)) return game.url;
  const scheme = page.protocol === "https:" ? "wss:" : "ws:";
  return `${scheme}//${page.host}${game.url.startsWith("/") ? "" : "/"}${game.url}`;
}

/**
 * The world's web build, told where its server is and the party's game token,
 * and who is playing: the member id keeps their hero's save (T-24b; the kits
 * key saves by it, so two friends with the same name keep their own) and the
 * name goes on their name tag.
 */
export function worldLink(
  game: Pick<PartyGame, "url" | "gameSlug" | "token"> & Partial<Pick<PartyGame, "web" | "version">>,
  page: Pick<Location, "protocol" | "host">,
  who?: { id: string; name?: string },
): string {
  const q = new URLSearchParams({ server: worldSocketUrl(game, page), token: game.token });
  if (who?.name) q.set("name", who.name);
  if (who?.id) q.set("member", who.id);
  // T-26: the party's own game, built for the web at the base the world runs; the Reload
  // addon reads `base` to catch up on live patches and to move to the next base on a restart.
  if (game.web?.startsWith("/party-worlds/")) {
    if (game.version) q.set("base", game.version);
    return `${game.web}?${q.toString()}`;
  }
  return `/worlds/${encodeURIComponent(game.gameSlug)}/index.html?${q.toString()}`;
}
