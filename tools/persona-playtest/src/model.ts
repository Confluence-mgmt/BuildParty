// The persona's brain. `PersonaModel` is what the driver calls each turn; the
// live one is Claude (claude.ts). The two here cost nothing and are used by
// `ci`: a scripted model (a fixed list of decisions, for driver tests) and a
// heuristic model (looks for its goal words among the visible elements, used
// for the dry calibration and smoke runs).
import type { Decision, Element, Persona, Usage } from "./schema.ts";
import { Decision as DecisionSchema } from "./schema.ts";

export interface Turn {
  persona: Persona;
  actor: { as: string; name: string; brief?: string; device: string };
  step: number;
  url: string;
  title: string;
  elements: Element[];
  elementsText: string;
  aria: string;
  text: string;
  busy: boolean;
  moreBelow: boolean;
  screenshot: Buffer;
  /** Seconds the screen has looked the same. */
  unchangedFor: number;
  /** Short memory: the last steps as "did -> result" lines. */
  history: string[];
  /** Result of the previous action when it failed (refused, gone, error). */
  lastError?: string;
  chat: Array<{ from: string; text: string }>;
  contentLevel: string;
  stepsLeft: number;
}

export interface PersonaModel {
  readonly name: string;
  next(turn: Turn): Promise<{ decision: Decision; usage?: Partial<Usage> }>;
}

/** Plays back fixed decisions; a function entry can look at the turn. */
export class ScriptedModel implements PersonaModel {
  readonly name = "scripted";
  readonly seen: Turn[] = [];
  private i = 0;
  constructor(private readonly script: Array<Decision | ((t: Turn) => Decision)>) {}
  async next(turn: Turn) {
    this.seen.push(turn);
    const entry = this.script[this.i++];
    if (!entry) return { decision: DecisionSchema.parse({ thought: "That's all I wanted to try.", action: { type: "done", outcome: "success" } }) };
    return { decision: DecisionSchema.parse(typeof entry === "function" ? entry(turn) : entry) };
  }
}

export interface HeuristicGoal {
  /** Words for the control that moves this persona forward, tried in order. */
  click: Array<string | RegExp>;
  /** Text to type when a text box is the only way on. */
  typeText?: string;
  /** Words on screen that mean the persona got what it came for. */
  successText: RegExp;
  /** The host shares the first link that looks like an invite. */
  shareInvite?: boolean;
}

/**
 * A cheap stand-in persona with no model: on each screen it clicks the first
 * visible element matching its goal words, types into an empty text box, and
 * says what a real person would note when nothing on screen matches. It finds
 * blatant problems only; it exists to exercise the plumbing for free.
 */
export class HeuristicModel implements PersonaModel {
  readonly name = "heuristic";
  private shared = false;
  private typed = new Set<string>();
  private openedLink = false;
  private lastClicked = new Map<string, number>();
  constructor(private readonly goal: HeuristicGoal) {}

  async next(t: Turn) {
    const d = (x: unknown) => ({ decision: DecisionSchema.parse(x) });
    if (this.goal.successText.test(t.text)) {
      if (this.goal.shareInvite && !this.shared) {
        const url = /https?:\/\/\S+\/join\/\S+/.exec(t.text)?.[0] ?? t.elements.map((e) => /https?:\/\/\S+\/join\/\S+/.exec(e.value ?? e.name)?.[0]).find(Boolean);
        if (url) {
          this.shared = true;
          return d({ thought: "Got the invite link, sending it to the gang.", action: { type: "share", text: `join my party ${url}` } });
        }
      }
      return d({ thought: "Made it, this is what I wanted.", notes: [{ kind: "delight", text: "I got where I wanted without help." }], action: { type: "done", outcome: "success" }, scores: { fun: 4, clarity: 4 } });
    }
    const link = t.chat.map((m) => /https?:\/\/\S+/.exec(m.text)?.[0]).find(Boolean);
    if (link && !this.openedLink && t.history.length === 0) {
      this.openedLink = true;
      return d({ thought: "My friend sent a link, opening it.", action: { type: "open_link", url: link } });
    }
    const empty = t.elements.find((e) => e.role === "textbox" && !e.value && !this.typed.has(`${t.url}|${e.name}`));
    if (empty && this.goal.typeText) {
      this.typed.add(`${t.url}|${empty.name}`);
      return d({ thought: `It wants something typed in "${empty.name || "the box"}".`, action: { type: "type", ref: empty.ref, text: this.goal.typeText } });
    }
    for (const want of this.goal.click) {
      const el = t.elements.find((e) => !e.disabled && (typeof want === "string" ? e.name.toLowerCase().includes(want.toLowerCase()) : want.test(e.name)));
      if (!el) continue;
      const key = `${t.url}|${el.name}`;
      const times = this.lastClicked.get(key) ?? 0;
      if (times >= 2) continue; // clicked it twice already and nothing changed
      this.lastClicked.set(key, times + 1);
      return d({ thought: `"${el.name}" looks like the way forward.`, action: { type: "click", ref: el.ref } });
    }
    if (t.busy || (t.unchangedFor > 0 && t.unchangedFor < t.persona.give_up_after_s)) {
      return d({ thought: "Nothing's happening yet, I'll give it a moment.", action: { type: "wait", seconds: 5 } });
    }
    if (t.moreBelow) return d({ thought: "Maybe it's further down.", action: { type: "scroll", direction: "down" } });
    const wanted = this.goal.click.map((w) => (typeof w === "string" ? `"${w}"` : String(w))).join(" or ");
    return d({
      thought: `I don't see anything like ${wanted}. I'm stuck.`,
      notes: [
        { kind: "missing", text: `I expected a button like ${wanted} and there isn't one I can see.` },
        { kind: "dead_end", text: `Nothing on this screen moves me forward (${t.elements.length} things to tap, none fit).` },
      ],
      action: { type: "done", outcome: "gave_up" },
      scores: { fun: 1, clarity: 1 },
    });
  }
}
