/**
 * Publish safety on the party server (T-31): mounts server/safety at /safety
 * with the party database, T-27 accounts, and the classifier for the models
 * mode (live: Haiku 5.5; fake: scripted, passes unless a test scripts it;
 * none: every model check fails closed). Decision 0031.
 */
import type { Auth } from "../../auth/src/index.ts";
import { ClaudeSafetyClassifier, createSafety, FakeSafetyClassifier, NoModelClassifier, type GalleryControl, type GameInfo, type Safety, type SafetyClassifier, type SafetyOptions } from "../../safety/src/index.ts";
import type { Config } from "./config.ts";
import type { Store } from "./db.ts";

export function safetyClassifier(mode: Config["models"]): SafetyClassifier | (() => SafetyClassifier) {
  if (mode === "live") return () => new ClaudeSafetyClassifier();
  if (mode === "fake") return new FakeSafetyClassifier();
  return new NoModelClassifier();
}

export interface SafetyDeps {
  config: Config;
  store: Store;
  accounts: Auth;
  gallery?: GalleryControl;
  describe?: (gameId: string) => GameInfo | undefined;
  classifier?: SafetyClassifier | (() => SafetyClassifier);
  /** T-31b: the client's address (trusted proxy aware) and account facts for counting reporters. */
  clientAddress?: SafetyOptions["clientAddress"];
  reporter?: SafetyOptions["reporter"];
  canSee?: SafetyOptions["canSee"];
}

export function createSafetyFor(d: SafetyDeps): Safety {
  return createSafety({
    sqlite: d.store.sqlite as unknown as Parameters<typeof createSafety>[0]["sqlite"],
    auth: d.accounts,
    classifier: d.classifier ?? safetyClassifier(d.config.safetyModels ?? d.config.models),
    gallery: d.gallery,
    describe: d.describe,
    isPartyHost: (partyId, token) => d.store.hasParty(partyId) && d.store.isHostToken(partyId, token),
    clientAddress: d.clientAddress,
    reporter: d.reporter,
    canSee: d.canSee,
  });
}
