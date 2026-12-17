/** Test helpers: T-27 auth plus the safety router on an in-memory SQLite behind express, and a fake gallery. */
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import Database from "better-sqlite3";
import express from "express";
import { createAuth, type Auth } from "../../auth/src/index.ts";
import { Browser, FakeParties } from "../../auth/tests/helpers.ts";
import { createSafety, FakeSafetyClassifier, type GalleryControl, type Safety, type SafetyOptions } from "../src/index.ts";

export { Browser };

export class FakeGallery implements GalleryControl {
  hidden = new Set<string>();
  unpublished = new Set<string>();
  calls: string[] = [];
  games = new Map<string, { title: string; ownerAccountIds: string[] }>();
  setHidden(id: string, hidden: boolean) {
    this.calls.push(`${hidden ? "hide" : "show"} ${id}`);
    if (hidden) this.hidden.add(id);
    else this.hidden.delete(id);
  }
  unpublish(id: string) {
    this.calls.push(`unpublish ${id}`);
    this.unpublished.add(id);
  }
}

export interface TestApp {
  base: string;
  auth: Auth;
  safety: Safety;
  gallery: FakeGallery;
  parties: FakeParties;
  sqlite: Database.Database;
  clock: { t: number };
  /** A signed-in browser; admin when asked (its id is put in the admin list). */
  user(name: string, admin?: boolean): Promise<Browser & { id: string }>;
  close(): Promise<void>;
}

export async function startApp(over: Partial<SafetyOptions> = {}): Promise<TestApp> {
  const sqlite = new Database(":memory:");
  const parties = new FakeParties();
  const gallery = new FakeGallery();
  const clock = { t: Date.UTC(2026, 11, 17, 12) };
  const app = express();
  const origins: string[] = [];
  // Auth re-syncs admins from this list at every sign-up, so tests push into it.
  const admins: string[] = [];
  const auth = createAuth({ sqlite, parties, origins, adminIds: admins, ceremoniesPerMinute: 100_000 });
  const safety = createSafety({
    sqlite,
    auth,
    classifier: new FakeSafetyClassifier(),
    gallery,
    describe: (id) => gallery.games.get(id),
    isPartyHost: (partyId, token) => parties.hostForToken(partyId, token) !== undefined,
    now: () => clock.t,
    log: () => undefined,
    ...over,
  });
  app.use("/auth", auth.router);
  app.use("/safety", safety.router);
  const server: Server = await new Promise((res) => {
    const s = app.listen(0, "127.0.0.1", () => res(s));
  });
  const base = `http://localhost:${(server.address() as AddressInfo).port}`;
  origins.push(base);
  return {
    base,
    auth,
    safety,
    gallery,
    parties,
    sqlite,
    clock,
    async user(name, admin = false) {
      const b = new Browser(base) as Browser & { id: string };
      const r = await b.register(name);
      if (r.status !== 201) throw new Error(`register ${name}: ${r.status} ${JSON.stringify(r.json)}`);
      b.id = r.json.account.id;
      if (admin) {
        admins.push(b.id);
        auth.store.syncAdmins(admins);
      }
      return b;
    },
    close: () => new Promise<void>((res) => server.close(() => res())),
  };
}

/** Bytes that sniff as PNG, with a marker the fake classifier can match. */
export function png(marker = ""): Buffer {
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(`IHDR ${marker}`)]);
}
