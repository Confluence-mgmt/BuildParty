// Reading short answers without a model. Consent is ONLY ever read here, never
// by a model: a post on the friend's behalf needs a clear yes in their words.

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

/** An instruction to change a draft: "make it about...", "can you add...", "change the title to...". */
export const CHANGE_RE =
  /^(?:can you |could you |would you |please |pls )?(?:please )?(?:make it|make|change it so|change it to|change it|change the \w+ to|change the \w+|turn it into|add|use|swap in|replace it with|rename it to|rename it|call it|shorten it|shorten the \w+)\b\s*(?:about\s+|so\s+(?:that\s+)?)?(.*)$/i;

export function changeOf(text: string): string | null {
  const c = text.replace(/\s+/g, " ").trim().replace(/[.!?]+$/, "");
  const m = CHANGE_RE.exec(c);
  return m ? m[1] || c : null;
}

/** A question to the buddy (not an answer). */
export function isQuestion(text: string): boolean {
  return text.includes("?") || /^(what|why|how|who|where|when|can|could|is|are|do|does|explain)\b/.test(NORM(text));
}

/** Dropping a draft entirely. */
export function isDrop(text: string): boolean {
  return /^(drop it|forget it|never ?mind|scrap it|skip it|cancel|don't post( it)?|dont post( it)?|delete it|leave it)\b/.test(NORM(text));
}

/** "That's all" in collect mode. */
export function isDone(text: string): boolean {
  return /^(that's all|thats all|nothing|nothing else|no|nope|nah|done|i'm good|im good|all good|no more|that's it|thats it)\b/.test(NORM(text));
}

/** Quick reactions to a relayed card that need no model. */
export function quickReaction(text: string): "up" | "down" | "skip" | null {
  const t = NORM(text);
  if (/^(\+1|love it|love that|i love it|like it|i like it|yes|yeah|yep|nice|cool|awesome|great|fun|sounds fun|sounds great|amazing|into it|i'm in|im in|count me in|up|thumbs up)( it)?[ !.]*$/.test(t)) return "up";
  if (/^(-1|not for me|meh|no|nope|nah|not really|pass on it|boring|don't like it|dont like it|thumbs down|down)[ !.]*$/.test(t)) return "down";
  if (/^(skip|later|no opinion|no idea|dunno|idk|whatever|don't care|dont care|either way)[ !.]*$/.test(t)) return "skip";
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
