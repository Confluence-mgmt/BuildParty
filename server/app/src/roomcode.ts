/**
 * UI-2: room codes. A party's 4-letter code (MOSS, FERN) that friends can read
 * out over voice chat and type on a phone, like a Jackbox room code or a
 * Kahoot PIN. A code maps to one live invite of the party: it is a shortcut to
 * the invite link, not a credential. Typing it shows the usual join page,
 * which still seats a new member through the invite flow (name, then the
 * Colyseus join with that invite token), and revoking or expiring the invite
 * kills the code.
 *
 * Codes live in memory: a restart forgets them, and the next request from the
 * host's party page gets a fresh one. Unique among live codes; a code is freed
 * when its invite stops being live, when the host turns it off, or after
 * `ttlMs` without a request.
 */
import { randomInt } from "node:crypto";

/**
 * Short, friendly, everyday words: nature, food, animals, things. Checked by
 * hand for anything rude, violent or easily misread as rude in English, and
 * by tests/roomcode.test.ts against a blocklist. Four letters, A to Z only.
 */
export const ROOM_WORDS: readonly string[] = [
  "ANTS", "APEX", "ARCH", "AURA", "AXLE", "BAKE", "BALL", "BAND", "BARN", "BEAM",
  "BEAN", "BEAR", "BELL", "BIKE", "BIRD", "BLUE", "BOAT", "BOLT", "BOOK", "BOOT",
  "BUGS", "BUNK", "BUOY", "CAKE", "CALM", "CAMP", "CAPE", "CARD", "CART", "CAVE",
  "CHIP", "CITY", "CLAM", "CLAY", "COAL", "COAT", "CODE", "COIN", "COMB", "CONE",
  "CORN", "COVE", "CRAB", "CUBE", "CURL", "DART", "DAWN", "DECK", "DEER", "DESK",
  "DIAL", "DICE", "DISH", "DOCK", "DOME", "DOOR", "DOVE", "DRUM", "DUCK", "DUNE",
  "DUSK", "ECHO", "EDGE", "EPIC", "FARM", "FAWN", "FERN", "FIGS", "FISH", "FLAG",
  "FOAM", "FOLK", "FORK", "FORT", "FROG", "GATE", "GEAR", "GEMS", "GIFT", "GLOW",
  "GOAT", "GOLD", "GOLF", "GULL", "HALO", "HARE", "HARP", "HAWK", "HERB", "HERO",
  "HIKE", "HILL", "HIVE", "HOOP", "HORN", "IDEA", "INKY", "IRIS", "ISLE", "JADE",
  "JAZZ", "JEEP", "JOGS", "JUMP", "KALE", "KELP", "KITE", "KIWI", "KNOT", "LACE",
  "LAKE", "LAMP", "LARK", "LAVA", "LEAF", "LIME", "LION", "LOAF", "LOFT", "LOOM",
  "LUTE", "LYNX", "MAPS", "MASK", "MAZE", "MEOW", "MILK", "MINT", "MIST", "MOLE",
  "MOON", "MOSS", "MOTH", "MULE", "NEST", "NEWT", "NOTE", "OAKS", "OARS", "OATS",
  "OBOE", "OPAL", "OVAL", "OWLS", "PALM", "PARK", "PEAR", "PIER", "PINE", "PINK",
  "PLUM", "POEM", "POND", "PONY", "PUMA", "QUIZ", "RAFT", "RAIN", "RAMP",
  "REEF", "RICE", "RING", "ROAD", "ROBE", "ROOF", "ROSE", "RUBY", "SAGE", "SAIL",
  "SALT", "SAND", "SEAL", "SEED", "SHIP", "SILK", "SNOW", "SOAP", "SOCK", "SODA",
  "SOFA", "SONG", "SOUP", "STAR", "SWAN", "TACO", "TAIL", "TEAL", "TENT", "TIDE",
  "TILE", "TOAD", "TOFU", "TOYS", "TRAM", "TREE", "TUBA", "TUNA", "TUNE", "UNIT",
  "VASE", "VEST", "VINE", "WAND", "WAVE", "WIND", "WING", "WISP", "WOLF", "WOOD",
  "WOOL", "YAKS", "YARN", "YETI", "YOGA", "YOLK", "YURT", "ZANY", "ZEST", "ZINC",
  "ZONE", "ZOOM",
];

/**
 * How long a code lives without anyone asking for it again. The host's party
 * page renews it every minute while open, so a code lives only while the party
 * is actually in use (closed tabs free their code within 15 minutes).
 */
export const ROOM_CODE_TTL_MS = 15 * 60 * 1000;
/** A code's own invite outlives the code by 5 minutes, then expires by itself (bounds what a restart leaves behind). */
export const ROOM_CODE_INVITE_TTL_S = ROOM_CODE_TTL_MS / 1000 + 5 * 60;

export interface RoomCodeEntry {
  code: string;
  partyId: string;
  /** The invite the code opens (the raw token: the code route hands it to the join page). */
  inviteToken: string;
  /** Last time it was issued or renewed (ms). */
  at: number;
}

/** Normalises what someone typed ("moss", " M O S S ") to the stored form, or undefined if it cannot be a code. */
export function normaliseCode(typed: string): string | undefined {
  const c = typed.replace(/[\s-]/g, "").toUpperCase();
  return /^[A-Z]{4}$/.test(c) ? c : undefined;
}

export class RoomCodes {
  private byCode = new Map<string, RoomCodeEntry>();
  private byParty = new Map<string, string>();
  /** Parties whose host turned the code off; the host's refresh does not bring it back. */
  private off = new Set<string>();

  constructor(
    private readonly opts: {
      /** True while the invite token still opens the party (not revoked, not expired). */
      inviteLive: (token: string) => boolean;
      now?: () => number;
      ttlMs?: number;
      words?: readonly string[];
      /** Random index below n (tests pass a fixed one). */
      random?: (n: number) => number;
      /** Called whenever a code dies (TTL, takeover, replace, remove): the server revokes its invite. */
      onDrop?: (e: RoomCodeEntry) => void;
    },
  ) {}

  private now(): number {
    return this.opts.now?.() ?? Date.now();
  }

  private live(e: RoomCodeEntry): boolean {
    return this.now() - e.at < (this.opts.ttlMs ?? ROOM_CODE_TTL_MS) && this.opts.inviteLive(e.inviteToken);
  }

  private drop(e: RoomCodeEntry): void {
    this.byCode.delete(e.code);
    if (this.byParty.get(e.partyId) === e.code) this.byParty.delete(e.partyId);
    // Every way a code dies revokes its invite, so a token handed out by the code never outlives it.
    this.opts.onDrop?.(e);
  }

  /** The party's live code, renewed; undefined when it has none (or its invite died). */
  current(partyId: string): RoomCodeEntry | undefined {
    const code = this.byParty.get(partyId);
    const e = code ? this.byCode.get(code) : undefined;
    if (!e) return undefined;
    if (!this.live(e)) {
      this.drop(e);
      return undefined;
    }
    e.at = this.now();
    return e;
  }

  /**
   * Gives the party a code (call after `current` came back empty). `invite` is
   * called only once a free word is found, so a full list makes no invite.
   * Undefined when the host turned the code off, or every word is taken: the client
   * then shows the link and QR only.
   */
  issue(partyId: string, invite: string | (() => string)): RoomCodeEntry | undefined {
    if (this.off.has(partyId)) return undefined;
    const old = this.byParty.get(partyId);
    if (old) {
      const e = this.byCode.get(old);
      if (e) this.drop(e);
    }
    const words = this.opts.words ?? ROOM_WORDS;
    const random = this.opts.random ?? randomInt;
    // Random start, then walk the list: never loops forever, and finds the last free word.
    const start = random(words.length);
    for (let i = 0; i < words.length; i++) {
      const code = words[(start + i) % words.length]!;
      const taken = this.byCode.get(code);
      if (taken && this.live(taken)) continue;
      if (taken) this.drop(taken);
      const inviteToken = typeof invite === "string" ? invite : invite();
      const e: RoomCodeEntry = { code, partyId, inviteToken, at: this.now() };
      this.byCode.set(code, e);
      this.byParty.set(partyId, code);
      return e;
    }
    return undefined;
  }

  /** The host turned the code off: forget it and stay off until `enable`. Returns what it was. */
  remove(partyId: string): RoomCodeEntry | undefined {
    this.off.add(partyId);
    const code = this.byParty.get(partyId);
    const e = code ? this.byCode.get(code) : undefined;
    if (e) this.drop(e);
    else this.byParty.delete(partyId);
    return e;
  }

  /** True while the host has the code turned off. */
  isOff(partyId: string): boolean {
    return this.off.has(partyId);
  }

  /** The host turned the code back on (the next `issue` makes a new one). */
  enable(partyId: string): void {
    this.off.delete(partyId);
  }

  /** What a typed code opens, or undefined (unknown, expired, or its invite is gone). */
  lookup(typed: string): RoomCodeEntry | undefined {
    const code = normaliseCode(typed);
    const e = code ? this.byCode.get(code) : undefined;
    if (!e) return undefined;
    if (!this.live(e)) {
      this.drop(e);
      return undefined;
    }
    return e;
  }

  /** Live codes now (tests, metrics). */
  get size(): number {
    return this.byCode.size;
  }
}
