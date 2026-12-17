import type { BoardState, Card } from "@buildparty/protocol";

/** The pitch to show friends: the best-scoring merged or pitch card, if any. */
export function bestPitch(board: BoardState | undefined): Card | undefined {
  if (!board) return undefined;
  const score = (c: Card) => Object.values(c.votes).reduce((a, b) => a + b, 0);
  return [...board.cards]
    .filter((c) => c.kind === "pitch" || c.kind === "merged")
    .sort((a, b) => score(b) - score(a) || (b.kind === "merged" ? 1 : 0) - (a.kind === "merged" ? 1 : 0))[0];
}

/**
 * Text any member wrote (pitch title and line, the host's name): no
 * @everyone/@here or <@id>/<#id> pings, no Discord markdown, no masked links
 * ([text](url) is escaped), and one line only (T-26b).
 */
export function discordSafe(s: string): string {
  return s
    .replace(/\s+/g, " ")
    .trim()
    .replace(/<([@#][!&]?)(\d+)>/g, (_m, kind: string, id: string) => `<${kind[0]}\u200b${kind.slice(1)}${id}>`)
    .replace(/@(everyone|here)/gi, "@\u200b$1")
    .replace(/[\\*_~|`>[\]()]/g, (c) => `\\${c}`);
}

/**
 * T-43: invite text ready to paste into Discord (or any chat). Discord shows
 * **bold**, and a bare link on its own line unfurls; keep it short.
 */
export function inviteText(o: { url: string; hostName?: string; pitch?: Pick<Card, "title" | "oneLine"> }): string {
  const host = o.hostName ? discordSafe(o.hostName) : "";
  const who = host ? `${host} is making a game` : "We're making a game";
  const lines = [`🎮 ${who} on BuildParty, with AI buddies doing the heavy lifting. Join in!`];
  if (o.pitch) lines.push(`**${discordSafe(o.pitch.title)}**: ${discordSafe(o.pitch.oneLine)}`);
  else lines.push("Bring one idea for a game you'd love to play with friends.");
  lines.push(o.url);
  return lines.join("\n");
}
