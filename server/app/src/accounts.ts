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
import { Party } from "./party.ts";
import type { BoardState } from "@buildparty/protocol";

export interface AccountsDeps {
  config: Config;
  store: Store;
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
  // The host never changes, so the stored snapshot has it even when the room is not loaded.
  const snapshotHost = d.store.sqlite.prepare("SELECT json_extract(snapshot, '$.party.hostId') AS h FROM parties WHERE id = ?");
  /**
   * The Board without loading a room (no agents, no memory kept): the live
   * room's state when it is open, else the stored snapshot plus events.
   */
  const boardOf = (partyId: string): BoardState | undefined => {
    const room = d.loadedRoom(partyId);
    if (room) return room.party.state;
    if (!d.store.hasParty(partyId)) return undefined;
    return Party.restore(d.store, partyId, d.config.snapshotEvery)?.state;
  };
  const hostOf = (partyId: string): string | undefined =>
    d.loadedRoom(partyId)?.party.state.party.hostId ?? ((snapshotHost.get(partyId) as { h: string | null } | undefined)?.h ?? undefined);
  return {
    memberForToken(partyId, token) {
      const memberId = d.store.memberForToken(partyId, token);
      if (!memberId) return undefined;
      // Member tokens are only ever issued to seated members; with the room open, also check they are still in it.
      const room = d.loadedRoom(partyId);
      return !room || room.party.state.members.some((m) => m.id === memberId) ? memberId : undefined;
    },
    hostForToken(partyId, token) {
      if (!token || !d.store.hasParty(partyId) || !d.store.isHostToken(partyId, token)) return undefined;
      return hostOf(partyId);
    },
    hostOf,
    async summary(partyId, memberId): Promise<Omit<GameSummary, "role"> | undefined> {
      const s = boardOf(partyId);
      if (!s) return undefined;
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
        // The newest of: the party's game worlds (T-24) and its last Board activity.
        lastPlayedAt: Math.max(d.lastPlayed?.(partyId) ?? 0, ev ?? made),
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
