// Guardrails: no copying named commercial games or IP (offer an original take
// instead), and no scope that won't fit one sitting in one kit.

export interface IpHit {
  /** The matched name, lower-cased and without accents. */
  name: string;
  /** An original take that keeps the feel and drops names, characters and art. */
  take: string;
}

// Unambiguous names only: words that are also ordinary English ("doom",
// "portal", "halo", "hades", "sonic") are left out to avoid false alarms; the
// model check in live runs catches subtler cases.
const IP: [RegExp, string][] = [
  [/pok[eé]\s?mon|pikachu|charizard|poke\s?balls?/, "A creature-collecting adventure where you befriend creatures you design yourself, each with one odd power."],
  [/super mario|mario( kart| bros| party)?|luigi|bowser|princess peach/, "A bright side-scrolling platformer starring a hero you invent, stomping goofy enemies on the way to a flag."],
  [/zelda|hyrule|\blink to the past/, "A top-down adventure where a small hero explores a few rooms, finds one new tool and opens the way forward."],
  [/minecraft|creeper/, "A small block world where you mine, build and hunt for one hidden goal block."],
  [/fortnite|pubg|apex legends|battle royale/, "An arena where you outlast waves of rivals in a shrinking zone, built for one player against bots."],
  [/among us/, "A short social-deduction puzzle where you spot the odd one out among a handful of suspicious robots."],
  [/tetris/, "A falling-pieces puzzle with your own twist on how pieces clear."],
  [/pac-?man/, "A maze chase where you collect every dot while four rivals hunt you."],
  [/sonic the hedgehog|sonic mania|knuckles the echidna/, "A speedy platformer where momentum carries a hero you invent through loops and ramps."],
  [/call of duty|counter-?strike|valorant|overwatch|halo infinite/, "A tight retro shooter with original enemies and one trusty weapon."],
  [/league of legends|dota/, "A short lane battle against bots with a hero you design."],
  [/clash royale|clash of clans/, "A lane battle where you place units to push a rival's towers back."],
  [/candy crush|bejeweled/, "A match-three puzzle with your own theme and one special piece."],
  [/angry birds/, "A physics launcher where you knock down wobbly towers with your own odd projectiles."],
  [/flappy bird/, "A one-button flyer weaving through gaps, with a creature and theme you invent."],
  [/stardew( valley)?|animal crossing/, "A cozy little village where you grow, gather and help neighbours you invent over a few short days."],
  [/hollow knight|celeste\b|cuphead|undertale|terraria|geometry dash|subway surfers|fall guys|rocket league|plants vs\.? zombies|vampire survivors|slay the spire|elden ring|dark souls|grand theft auto|\bgta\b|red dead|the sims|roblox|crossy road|temple run/, "An original game in the same genre, with your own hero, world and one mechanic no one else has."],
  [/harry potter|hogwarts|star wars|jedi|lord of the rings|hobbit|marvel|spider-?man|batman|superman|avengers|disney|mickey mouse|frozen elsa|barbie|shrek|naruto|one piece|dragon ball|godzilla|transformers|lego|nintendo|sega|hello kitty|peppa pig|paw patrol|sponge\s?bob|minions/, "An original world with heroes you invent, keeping the feel you liked and none of the names, characters or art."],
];

export function findIp(text: string): IpHit | null {
  // Strip accents (combining marks too) so "Poke\u0301mon" matches like "Pokemon".
  const t = text.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  for (const [re, take] of IP) {
    const m = new RegExp(`(^|[^a-z0-9])(${re.source})([^a-z0-9]|$)`).exec(t);
    if (m) return { name: m[2], take };
  }
  return null;
}

/** True when any of the texts names a commercial game or IP. */
export function hasIp(...texts: string[]): boolean {
  return texts.some((t) => findIp(t) !== null);
}

export interface CreepHit {
  /** What was asked for, as written. */
  text: string;
  /** The item to park in the Later list. */
  later: string;
}

const CREEP: [RegExp, string | null][] = [
  [/\bmmo(rpg)?s?\b|massively multiplayer/, "MMO-sized online world"],
  [/\bopen[- ]world\b/, "Open world"],
  [/\b\d{2,}\+?\s*(levels?|hours?|maps?|worlds?|stages?|characters?|weapons?|bosses|quests?)\b/, null],
  [/\b(online|multiplayer|co-?op|pvp|split[- ]screen|\d+[- ]?players?|with friends)\b/, "Multiplayer (comes with the party layer in M2)"],
  [/\bcrafting( system)?\b/, "Crafting"],
  [/\bskill[- ]trees?\b/, "Skill tree"],
  [/\b(procedural(ly)?[- ]generated|infinite|endless) (world|universe|planet|galaxy|map)s?\b/, "Endless generated world"],
  [/\bbranching (story|stories|dialogue|narrative|endings)\b/, "Branching story"],
  [/\bvoice[- ]?(acted|acting|over)\b/, "Voice acting"],
  [/\b(trading|economy|marketplace|auction house)\b/, "Player economy and trading"],
  [/\b(full|whole|long) (game|campaign|story)\b|\bcampaign\b/, "A full campaign"],
  [/\b(level editor|mod support|user-generated)\b/, "Level editor"],
];

/** The multiplayer rule: kept for a solo flow, lifted inside a party (group games are expected to be multiplayer). */
const MULTIPLAYER = CREEP.find(([, later]) => later?.startsWith("Multiplayer"))![0];

/** Where a scope check runs: a solo flow (default) or a party (T-15). */
export interface ScopeContext {
  party?: boolean;
}

function rulesFor(ctx?: ScopeContext): [RegExp, string | null][] {
  return ctx?.party ? CREEP.filter(([re]) => re !== MULTIPLAYER) : CREEP;
}

/** Scope creep in a text. Inside a party, co-op and multiplayer are not creep (an MMO still is). */
export function findCreep(text: string, ctx?: ScopeContext): CreepHit[] {
  const t = text.toLowerCase();
  const hits: CreepHit[] = [];
  for (const [re, later] of rulesFor(ctx)) {
    const m = re.exec(t);
    if (m) hits.push({ text: text.substr(m.index, m[0].length), later: later ?? cap(text.substr(m.index, m[0].length)) });
  }
  return hits;
}

/** Parked items, deduplicated, in first-seen order. */
export function laterOf(hits: CreepHit[]): string[] {
  return [...new Set(hits.map((h) => h.later))];
}

/**
 * Cut the clauses and phrases of a pitch that won't fit one sitting.
 * "An open world MMO platformer with 100 levels, online co-op" -> "A platformer".
 */
export function trimCreep(text: string, ctx?: ScopeContext): { kept: string; cut: string[] } {
  const rules = rulesFor(ctx);
  // Split keeping the separators, so the clauses we keep read naturally.
  const parts = text.split(/(,|;|\band\b|\bwith\b|\bplus\b)/i);
  const hits: CreepHit[] = [];
  let out = "";
  for (let i = 0; i < parts.length; i += 2) {
    const c = parts[i];
    const sep = i > 0 ? parts[i - 1] : "";
    const h = findCreep(c, ctx);
    hits.push(...h);
    if (!h.length) {
      if (c.trim() && !/^(a|an|the)$/i.test(c.trim())) out += (out ? sep : "") + c;
      continue;
    }
    if (i > 0) continue; // a whole extra clause of scope: drop it
    let s = c;
    for (const [re] of rules) s = s.replace(new RegExp(re.source, "gi"), " ");
    if (s.trim() && !/^(a|an|the)$/i.test(s.trim())) out += s;
  }
  // Creep phrases that straddle a separator ("play with friends") survive the
  // clause split: strip them from what is left, and judge the cut on the whole text.
  for (const [re] of rules) out = out.replace(new RegExp(re.source, "gi"), " ");
  hits.push(...findCreep(text, ctx));
  out = out.replace(/\s+/g, " ").replace(/\s+([,;])/g, "$1").replace(/\b(with|and|plus|to play)\s*$/i, "").replace(/^[,;\s]+|[,;\s]+$/g, "").trim();
  out = out.replace(/^(a|an)\s+(\S)/i, (_m, art: string, ch: string) => {
    const an = /[aeiou]/i.test(ch);
    const word = an ? "an" : "a";
    return `${art[0] === art[0].toUpperCase() ? cap(word) : word} ${ch}`;
  });
  return { kept: cap(out), cut: laterOf(hits) };
}

/** Split a list answer: new lines, semicolons, commas or numbered/bulleted items. */
export function splitList(text: string): string[] {
  return text
    .split(/\n|;|,/)
    .map((s) => s.replace(/^\s*(\d+[.)]|[-*•]|[a-z]\))\s*/i, "").trim())
    .filter(Boolean);
}

export function cap(s: string): string {
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}

/** Collapse whitespace and newlines: every brief field is one line. */
export function oneLine(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}
