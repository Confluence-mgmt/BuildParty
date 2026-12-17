import type { PartyGame } from "@buildparty/protocol";

/** The game server's WebSocket URL: a same-origin path gets the ws or wss scheme to match the page (T-22). */
export function worldSocketUrl(game: Pick<PartyGame, "url">, page: Pick<Location, "protocol" | "host">): string {
  if (/^wss?:\/\//.test(game.url)) return game.url;
  const scheme = page.protocol === "https:" ? "wss:" : "ws:";
  return `${scheme}//${page.host}${game.url.startsWith("/") ? "" : "/"}${game.url}`;
}

/** The world's web build, told where its server is and the party's game token. */
export function worldLink(game: Pick<PartyGame, "url" | "gameSlug" | "token">, page: Pick<Location, "protocol" | "host">): string {
  const q = new URLSearchParams({ server: worldSocketUrl(game, page), token: game.token });
  return `/worlds/${encodeURIComponent(game.gameSlug)}/index.html?${q.toString()}`;
}
