import type { PartyGame } from "@buildparty/protocol";

/** The game server's WebSocket URL: a same-origin path gets the ws or wss scheme to match the page (T-22). */
export function worldSocketUrl(game: Pick<PartyGame, "url">, page: Pick<Location, "protocol" | "host">): string {
  if (/^wss?:\/\//.test(game.url)) return game.url;
  const scheme = page.protocol === "https:" ? "wss:" : "ws:";
  return `${scheme}//${page.host}${game.url.startsWith("/") ? "" : "/"}${game.url}`;
}

/**
 * The world's web build, told where its server is (the /play URL carries the
 * member's signed world ticket, T-32a) and the party's game token, and the
 * name for their name tag. No member id: the game server takes it from the
 * ticket (T-24d), so nobody can play as someone else by editing the link.
 *
 * T-26d: all of it travels in the URL fragment (`#server=...&token=...`): the
 * browser never sends a fragment to the server (no ticket in request logs or
 * a Referer), and the build, which runs sandboxed with an opaque origin, has
 * no storage to read it from anyway. The kits read the fragment first and the
 * query second (games/_kits/<kit>/addons/bp_kit/kit_boot.gd).
 */
export function worldLink(
  game: Pick<PartyGame, "url" | "gameSlug" | "token"> & Partial<Pick<PartyGame, "web" | "version">>,
  page: Pick<Location, "protocol" | "host">,
  who?: { name?: string },
): string {
  const q = new URLSearchParams({ server: worldSocketUrl(game, page), token: game.token });
  if (who?.name) q.set("name", who.name);
  // T-24e: the game asks this party page for a fresh world ticket before every join and retry
  // (serveWorldTickets); the one in `server` only stands in when the page does not answer.
  if (game.url.startsWith("/play/")) q.set("fresh", "1");
  // T-26: the party's own game, built for the web at the base the world runs; the Reload
  // addon reads `base` to catch up on live patches and to move to the next base on a restart.
  if (game.web?.startsWith("/party-worlds/")) {
    if (game.version) q.set("base", game.version);
    return `${game.web}#${q.toString()}`;
  }
  return `/worlds/${encodeURIComponent(game.gameSlug)}/index.html#${q.toString()}`;
}

/**
 * T-26d: the world tabs this page opened ("Join world"). Builds run with an
 * opaque origin, so their call-outs arrive as messages from origin "null";
 * the party tab takes those only from a window it opened or from a frame of
 * its own page (src/lib/callout.ts).
 */
const opened = new Set<WindowProxy>();

/** Opens a world tab and remembers it (for its call-outs). Returns false when the browser blocked it. */
export function openWorld(href: string, win: Window = window): boolean {
  // Not noopener: the world posts its call-outs to its opener. The build is sandboxed without
  // allow-top-navigation and allow-popups-to-escape-sandbox, so it cannot navigate this tab.
  const w = win.open(href, "_blank");
  if (!w) return false;
  opened.add(w);
  return true;
}

/** A frame of this page, or a world tab it opened with openWorld (messages from origin "null"). */
export function isOurWorldSource(source: MessageEventSource | null, win: Window = window): boolean {
  if (!source) return false;
  if (isWorldWindow(source)) return true;
  for (const f of Array.from(win.document.querySelectorAll("iframe"))) if (f.contentWindow === source) return true;
  return false;
}

/** A window this page opened with openWorld, still open. */
export function isWorldWindow(source: unknown): boolean {
  for (const w of opened) {
    if (w.closed) opened.delete(w);
    else if (w === source) return true;
  }
  return false;
}

/** T-24e: a URL without its `ticket` query parameter (world tickets change every minute; the world does not). */
export function withoutTicket(url: string): string {
  const q = url.indexOf("?");
  if (q < 0) return url;
  const hash = url.indexOf("#", q);
  const query = url.slice(q + 1, hash < 0 ? undefined : hash);
  const kept = query.split("&").filter((p) => p && p.split("=")[0] !== "ticket");
  return url.slice(0, q) + (kept.length ? `?${kept.join("&")}` : "") + (hash < 0 ? "" : url.slice(hash));
}

/** T-24e: the same world link, whatever ticket each one carries (also inside its encoded `server`); T-26d: in the fragment or the query. */
export function sameWorldLink(a: string, b: string): boolean {
  const norm = (u: string) => {
    const i = u.search(/[?#]/);
    if (i < 0) return u;
    const params = new URLSearchParams(u.slice(i + 1));
    params.delete("ticket");
    const server = params.get("server");
    if (server !== null) params.set("server", withoutTicket(server));
    return `${u.slice(0, i)}${u[i]}${params.toString()}`;
  };
  return norm(a) === norm(b);
}
