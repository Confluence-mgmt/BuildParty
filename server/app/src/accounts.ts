/**
 * Accounts on the party server (T-27): mounts server/auth at /auth and gives it
 * a view of the parties (tokens, hosts, My games rows) without auth knowing
 * about rooms. Decision 0027.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { createAuth, providersFromEnv, type Auth, type GameSummary, type PartyDirectory } from "../../auth/src/index.ts";
import type { Config } from "./config.ts";
import { newToken, type Store } from "./db.ts";
import type { PartyRoom } from "./room.ts";

export interface AccountsDeps {
  config: Config;
  store: Store;
  ensureRoom(partyId: string): Promise<PartyRoom | undefined>;
  loadedRoom(partyId: string): PartyRoom | undefined;
  /** T-24 hook: a world's last-played time for this party, when worlds exist. */
  lastPlayed?: (partyId: string) => number | undefined;
  env?: NodeJS.ProcessEnv;
}

function titleFor(slug: string | undefined, hostName: string): string {
  if (!slug) return `${hostName}'s party`;
  const words = slug.replace(/-/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function partyDirectory(d: AccountsDeps): PartyDirectory {
  const lastEvent = d.store.sqlite.prepare("SELECT MAX(at) AS at FROM events WHERE party_id = ?");
  const created = d.store.sqlite.prepare("SELECT created_at AS at FROM parties WHERE id = ?");
  const isMember = (partyId: string, memberId: string) => !!d.loadedRoom(partyId)?.party.state.members.some((m) => m.id === memberId);
  return {
    memberForToken(partyId, token) {
      const memberId = d.store.memberForToken(partyId, token);
      return memberId && isMember(partyId, memberId) ? memberId : undefined;
    },
    hostForToken(partyId, token) {
      if (!token || !d.store.hasParty(partyId) || !d.store.isHostToken(partyId, token)) return undefined;
      return d.loadedRoom(partyId)?.party.state.party.hostId;
    },
    hostOf(partyId) {
      return d.loadedRoom(partyId)?.party.state.party.hostId;
    },
    async summary(partyId, memberId): Promise<Omit<GameSummary, "role"> | undefined> {
      const room = await d.ensureRoom(partyId);
      if (!room) return undefined;
      const s = room.party.state;
      const host = s.members.find((m) => m.id === s.party.hostId);
      const me = s.members.find((m) => m.id === memberId);
      const ev = (lastEvent.get(partyId) as { at: number | null } | undefined)?.at;
      const made = (created.get(partyId) as { at: number } | undefined)?.at ?? 0;
      const slug = s.party.gameSlug;
      const built = slug && existsSync(join(d.config.playDir, slug, "index.html"));
      return {
        partyId,
        title: titleFor(slug, host?.name ?? "Host"),
        phase: s.party.phase,
        gameSlug: slug,
        memberName: me?.name ?? "You",
        members: s.members.length,
        // [guess] Until T-24's worlds are wired in, the last Board activity counts as last played.
        lastPlayedAt: d.lastPlayed?.(partyId) ?? ev ?? made,
        playUrl: built ? `/play/${slug}/` : undefined,
      };
    },
    issueMemberToken(partyId, memberId) {
      const token = newToken();
      d.store.createMemberToken(partyId, memberId, token);
      return token;
    },
  };
}

export function createAccounts(d: AccountsDeps): Auth {
  const env = d.env ?? process.env;
  const origins = d.config.publicUrl ? [d.config.publicUrl] : undefined;
  return createAuth({
    sqlite: d.store.sqlite as unknown as Parameters<typeof createAuth>[0]["sqlite"],
    parties: partyDirectory(d),
    origins,
    rpID: env.AUTH_RP_ID || undefined,
    adminIds: d.config.adminIds,
    providers: providersFromEnv(env),
    secureCookies: env.AUTH_INSECURE_COOKIES !== "1",
  });
}
