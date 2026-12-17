// Public surface of the buddy agent (T-12). T-15 wires BuddyHub into the PartyRoom.
export { Buddy, IDEATE_STEPS, renderQuestion, checkCard, fallbackPitch } from "./buddy.ts";
export { BuddyHub, BUDDY_FLOOR_USD, BUDDY_SHARE, buddyCapUsd, DEFAULT_CAP_USD, type HubOptions } from "./hub.ts";
export { InMemoryStore, type MemoryStore, type BuddyRecord } from "./memory.ts";
export { ClaudeBuddyModel, SpendMeter, MODELS, PRICES, costOf, type BuddyModel } from "./model.ts";
export { FakeBuddyModel } from "./fake.ts";
export { explainEvent, explainNotice } from "./explain.ts";
export { readConsent } from "./words.ts";
export { ClaudeConsentClassifier, CONSENT_MODEL, decideConsent, FakeConsentClassifier, MAX_CLASSIFY_CHARS, type ConsentAnswer, type ConsentClassifier, type ConsentRequest, type ConsentResult } from "./consent.ts";
export { portFromLink, type BoardPort, type BuddyAction, type BuddyGateway, type NoticeInput, type PartyLink } from "./types.ts";
