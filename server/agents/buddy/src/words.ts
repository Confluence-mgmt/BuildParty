// Reading short answers without a model. A clear consent is read here (the
// fast path); only a reply this calls "unclear" may go to the Haiku consent
// classifier (consent.ts, T-16), and code still drops any hedged model yes.

const NORM = (s: string) =>
  s
    .replace(/[’‘]/g, "'")
    .toLowerCase()
    .replace(/[^a-z0-9' +-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const YES_PHRASE =
  "(?:yes|y|yep|yeah|yup|ya|sure|ok|okay|k|go ahead|go for it|post it|do it|please do|sounds good|looks good|perfect|great|ship it|absolutely|definitely|of course|send it|sure why not|why not|yes post it|ok post it|sure post it|yes go ahead|ok go ahead|sure go ahead|yes do it|ok do it)";
/** The whole message is a yes phrase, optionally with "please"/"thanks" around it. Nothing else. */
const YES_ONLY = new RegExp(`^(?:(?:please|pls) )?${YES_PHRASE}(?: (?:please|pls|thanks|thank you|now))?$`);
const NO_START = /^(no|n|nope|nah|not yet|not really|wait|hold on|hold off|stop|don't|dont|do not|cancel|rather not|change|edit|tweak)\b/;
const NEG = /\b(no|nope|nah|not|don't|dont|do not|never|wait|hold|stop|cancel|change|edit|tweak|but|except|if|unless|later|instead|shorter|longer)\b/;

export type Consent = "yes" | "no" | "unclear";

/**
 * "yes" only when the whole message is a yes phrase ("yes", "sure", "ok post
 * it", "yes please"). A question, a hedge or any extra content is never a
 * yes: "no" when it starts with a no or carries a change ("yes but...",
 * "ok, just make the title shorter"), else "unclear".
 */
export function readConsent(text: string): Consent {
  if (text.includes("?")) return /^\s*(no|nope|nah)\b/i.test(text) ? "no" : "unclear";
  const t = NORM(text);
  if (!t) return "unclear";
  if (YES_ONLY.test(t)) return "yes";
  if (NO_START.test(t)) return "no";
  const first = new RegExp(`^${YES_PHRASE}\\b`).test(t);
  if (first && NEG.test(t)) return "no";
  return "unclear";
}

/** Optional lead-in before a request: "ok, ", "no, ", "can you ", "please ". */
const LEAD = String.raw`(?:(?:yes|yeah|ok|okay|sure|no|nope|nah|hmm)[,!.]?\s+)?(?:(?:can|could|would) you\s+|please\s+|pls\s+)?(?:please\s+)?`;

/** "call it Moon Farm", "rename it to ...", "change the title to ...": the new title, or null. */
export function renameOf(text: string): string | null {
  const c = text.replace(/\s+/g, " ").trim().replace(/[.!?]+$/, "");
  const m = new RegExp(String.raw`^${LEAD}(?:call it|name it|title it|rename it(?: to)?|change the (?:title|name) to|make the (?:title|name))\s+(.+)$`, "i").exec(c);
  if (!m) return null;
  const name = m[1]
    .replace(/[,;]?\s+(?:yes|yeah|ok|okay|please|pls|thanks|thank you)$/i, "")
    .replace(/^["“'‘]|["”'’]$/g, "")
    .trim();
  if (name.length < 2 || name.split(/\s+/).length > 6) return null;
  if (/^(?:a day|a night|quits|even|to|it|that|this|better|shorter|longer|cooler|nicer|good|something.*|anything.*|whatever.*|the same|same)$/i.test(name)) return null;
  return name;
}

const CHANGE_RE = new RegExp(
  String.raw`^${LEAD}(?:make it(?: about| so(?: that)?| into)?|make the \w+|change it(?: so(?: that)?| to| into)?|change the \w+(?: so(?: that)?)?|turn it into|add|use|swap in|replace it with|shorten it|shorten the \w+|i want it to|let it|give it)\s+(.+)$`,
  "i",
);
/** Words that say nothing about what to change ("use it", "add it to the board", "make it so"). */
const EMPTY = /^(it|that|this|so|them|one|this one|that one|it so|it to the board|it to board|to the board|the board|it please|it now|sure.*|as is|it as is)$/i;

/** An instruction to change a draft: what to change ("dragons" for "make it about dragons"), or null. */
export function changeOf(text: string): string | null {
  const c = text.replace(/\s+/g, " ").trim().replace(/[.!?]+$/, "");
  const m = CHANGE_RE.exec(c);
  if (!m) return null;
  const what = m[1].trim().replace(/(?:[, ]+(?:please|pls|thanks|thank you|now|then|already))+$/i, "").trim();
  if (EMPTY.test(what) || !/[a-z]{3,}/i.test(what)) return null;
  return what;
}

/** Go back to the earlier version ("undo", "no, go back", "use the old one", "the original"). */
export function isUndo(text: string): boolean {
  return /^(?:(?:no|nope|nah|actually|hmm|wait)[ ,]+)*(?:undo|undo that|go back|put it back|change it back|back to the original|the old one|use the old one|keep the old one|the first one|the original|keep the original|use the original|original)(?: (?:please|pls|thanks|one|version))*$/.test(NORM(text));
}

/** A change request anywhere in the message ("yes and add dragons", "love it, but make it about cats"). */
export function mentionsChange(text: string): boolean {
  if (renameOf(text) !== null || changeOf(text) !== null) return true;
  // "change nothing", "don't change it", "no changes": not a change.
  if (/\b(change|changes|changing|add|adding|remove|swap|replace) (nothing|a thing|anything)\b|\b(no|don't|dont|do not|not|nothing to|never|wouldn't|wouldnt|won't|wont) (change|changes|add|adding|rename|replace|swap|remove)\b/i.test(text)) return false;
  // "add it to the board", "yes add it", "make it so": consent wording, not a change.
  if (/\b(?:add|make|use) (?:it|this|that)(?: to the board| to board| so| now| please)*\b[.!]*$/i.test(text.trim()) && !/\b(?:make it|add it) (?:about|into|more|less|a |an )/i.test(text)) return false;
  return /\b(add|adding|make it|make the|change|changing|call it|rename|replace|swap|remove|drop the|instead of|more of|less of)\b/i.test(text);
}

/** A question to the buddy (not an answer). */
export function isQuestion(text: string): boolean {
  return text.includes("?") || /^(what|why|how|who|where|when|can|could|is|are|do|does|explain)\b/.test(NORM(text));
}

const POLITE = String.raw`(?: (?:please|pls|thanks|thank you))?`;

/** Dropping a draft: the whole message is a drop phrase ("drop it", "forget it", "don't post it"). */
export function isDrop(text: string): boolean {
  return new RegExp(String.raw`^(?:drop it|forget it|forget about it|scrap it|skip it|cancel|cancel it|don't post it|dont post it|do not post it|delete it|bin it|never ?mind|throw it away)${POLITE}$`).test(NORM(text));
}

/** Keep the draft as it is ("it's fine", "keep it", "leave it as is", "go back"). */
export function isKeep(text: string): boolean {
  return /^(?:(?:no|nah|nope|actually|never ?mind|hmm|ok|okay|oh)[ ,]+)*(?:it's fine|its fine|it is fine|that's fine|thats fine|fine|keep it|keep it as is|post it as is|post it like that|post it as it is|post the old one|it's fine as is|its fine as is|fine as is|keep it the same|keep the same|leave it|leave it as is|leave it the same|as is|it's good|its good|it's ok|its ok|all good|same|same as before|undo|go back|put it back|the old one|the first one|the original)(?: (?:actually|then|thanks|please|as is))*$/.test(NORM(text));
}

/** "That's all" in collect mode: the whole message, so "no, the jump should be floatier" is not a done. */
export function isDone(text: string): boolean {
  return /^(?:that's all|thats all|that is all|nothing|nothing else|no|nope|nah|done|i'm done|im done|i'm good|im good|all good|no more|that's it|thats it|nothing more|no worries|all set)(?: (?:thanks|thank you|for now|please))*$/.test(NORM(text));
}

const PRAISE = new Set(["love", "loved", "loving", "nailed", "great", "awesome", "amazing", "fun", "cool", "nice", "perfect", "brilliant", "best", "lovely", "sweet", "wow", "yes", "yeah", "yay"]);
const FILLER = new Set(["it", "that", "this", "idea", "buddy", "you", "players", "people", "will", "would", "so", "really", "very", "the", "a", "is", "what", "an", "i", "we", "all", "totally", "super", "omg", "oh", "sounds", "looks", "one", "game", "!", "lol", "haha"]);

/** Quick reactions to a relayed card that need no model. */
export function quickReaction(text: string): "up" | "down" | "skip" | null {
  const t = NORM(text);
  if (/^(\+1|love it|love that|i love it|like it|i like it|yes|yeah|yep|nice|cool|awesome|great|fun|sounds fun|sounds great|amazing|into it|i'm in|im in|count me in|up|thumbs up)( it)?[ !.]*$/.test(t)) return "up";
  if (/^(-1|not for me|meh|no|nope|nah|not really|pass on it|boring|don't like it|dont like it|thumbs down|down|i don't like it|i dont like it|i do not like it|not a fan)[ !.]*$/.test(t)) return "down";
  if (/^(?:hmm )?(skip|later|no opinion|no idea|dunno|idk|whatever|don't care|dont care|either way|not sure|i'm not sure|im not sure|maybe|eh)[ !.]*$/.test(t)) return "skip";
  // Pure praise is a +1 ("you nailed it buddy", "players will love it"): every word must be praise or filler,
  // so "love it, add dragons" or "great if it were shorter" go on to become cards.
  const words = t.split(" ");
  if (words.length <= 6 && words.some((w) => PRAISE.has(w)) && words.every((w) => PRAISE.has(w) || FILLER.has(w))) return "up";
  return null;
}

const WORRY = /\b(worr|concern|problem|issue|too (hard|long|big|much|many|slow|fast)|hate|don't want|dont want|won't|wont|can't|cant|shouldn't|confus|boring|annoying|unfair|risky|scary)\w*/;
const STATUS = /\b(what's happening|whats happening|what now|what's next|whats next|status|where are we|what are we doing|what phase|what's going on|whats going on)\b/;
const IDEA = /^(idea|what if|how about|maybe we|we could|could we|add|let's add|lets add|i think we should|also)\b/;

/** A model-free guess at what a message is, used when no model is set (or it fails). */
export function guessIntent(text: string, situation: "reaction" | "idle" | "collect"): "objection" | "addon" | "idea" | "status" | "smalltalk" {
  const t = NORM(text);
  if (STATUS.test(t)) return "status";
  if (WORRY.test(t)) return "objection";
  if (situation === "idle") return IDEA.test(t) ? "idea" : "smalltalk";
  // Reacting to a card or collecting for the leader: a real sentence is an add-on.
  return t.split(" ").length >= 3 ? "addon" : "smalltalk";
}

/** One line, trimmed to fit a Board field at a word boundary. */
export function fit(s: string, max: number): string {
  const one = s.replace(/\s+/g, " ").trim();
  if (one.length <= max) return one;
  const cut = one.slice(0, max - 1);
  const sp = cut.lastIndexOf(" ");
  return `${(sp > max / 2 ? cut.slice(0, sp) : cut).replace(/[,;:.\s]+$/, "")}…`;
}

/** Drop a conversational lead-in ("no, ", "ok so ") from a point before it goes on a card. */
export function stripLead(text: string): string {
  const t = text.trim().replace(/^(?:(?:no|nope|nah|ok|okay|so|well|hmm|um|yeah|yes)[,.!]?\s+)+/i, "");
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : text.trim();
}
