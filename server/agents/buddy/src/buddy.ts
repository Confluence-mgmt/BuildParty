// One buddy per friend. A small state machine (see memory.ts `Stage`) with
// models only for wording: what gets posted, and when, is decided here.
//
// Rules this file enforces (agents/buddy/AGENT.md):
//   - never post a card without a clear yes to "May I post this?" (words.ts)
//   - never put a named commercial game, character or brand on a card (T-06 guard)
//   - one question at a time, short and plain
import type { Card, CardLink, Member } from "@buildparty/protocol";
import { STEP_ORDER, VIBES, FlowSession, type Question, type StepId } from "../../../flow/src/engine.ts";
import { findCreep, findIp } from "../../../flow/src/guard.ts";
import { detectGenre, genreById } from "../../../flow/src/kits.ts";
import { decideConsent, type ConsentClassifier } from "./consent.ts";
import { partyActions } from "./asks.ts";
import { catchUp, isMidSession, laneAsked, wantsPlaytester } from "./catchup.ts";
import { readScopeChoice, scopeFlag, scopeLog, scopeQuestion } from "../../producer/src/scope.ts";
import { explainEvent, explainNotice } from "./explain.ts";
import { addTurn, note, type BuddyRecord, type Draft, type Relay, type Stage } from "./memory.ts";
import type { BuddyModel, ModelContext, RouteIntent, SpendMeter } from "./model.ts";
import type { BoardEvent, BoardPort, BuddyAction, NoticeInput } from "./types.ts";
import { changeOf, fit, guessIntent, isDone, isDrop, isKeep, isQuestion, isUndo, mentionsChange, quickReaction, readConsent, renameOf, stripLead } from "./words.ts";

/** The T-06 ideate steps the buddy interviews with (tone, scope and realize come later, as a group). */
export const IDEATE_STEPS: StepId[] = ["pitch", "vibe", "genre", "coreLoop", "mechanics"];

export const WARMUP = "To warm up: what's a game you played lately that made you grin?";

export interface BuddyDeps {
  port: BoardPort;
  model?: BuddyModel;
  meter: SpendMeter;
  maxTurns?: number;
}

export class Buddy {
  constructor(
    readonly memberId: string,
    readonly rec: BuddyRecord,
    private deps: BuddyDeps,
  ) {}

  get stage(): Stage {
    return this.rec.data.stage;
  }

  // ------------------------------------------------------------ helpers

  private member(id = this.memberId): Member | undefined {
    return this.deps.port.state().members.find((m) => m.id === id);
  }
  private get friendName(): string {
    return this.member()?.name ?? "friend";
  }
  private get buddyName(): string {
    return this.member()?.buddy.name ?? "Buddy";
  }
  /** In leader mode, the leader when it is someone else. */
  private otherLeader(): Member | undefined {
    const p = this.deps.port.state().party;
    if (p.mode !== "leader" || !p.leaderId || p.leaderId === this.memberId) return undefined;
    return this.member(p.leaderId);
  }
  private ctx(): ModelContext {
    return { buddyName: this.buddyName, friendName: this.friendName, summary: this.rec.summary, turns: this.rec.turns };
  }
  private set(stage: Stage): void {
    this.rec.data.stage = stage;
  }

  /** `choices` (UI-2): quick replies shown as chips; each must work when typed (tests/choices.test.ts). */
  private async say(text: string, choices?: readonly string[]): Promise<void> {
    addTurn(this.rec, { who: "buddy", text }, this.deps.maxTurns);
    if (choices) await this.deps.port.say(this.memberId, this.buddyName, text, [...choices]);
    else await this.deps.port.say(this.memberId, this.buddyName, text);
  }

  /** Call the model; any failure, refusal or spent cap means "use the built-in wording". */
  private async ask<T>(fn: (m: BuddyModel) => Promise<T | null>): Promise<T | null> {
    const m = this.deps.model;
    if (!m || !this.deps.meter.canSpend()) return null;
    try {
      return await fn(m);
    } catch (e) {
      process.stderr.write(`[buddy] model call failed, using built-in wording: ${(e as Error).message}\n`);
      return null;
    }
  }

  /** Model text for the friend: one short line, no IP; else the draft. */
  private clean(text: string | null, fallback: string, max = 400): string {
    if (!text) return fallback;
    const t = text.trim();
    if (!t || t.length > max || findIp(t)) return fallback;
    return t;
  }

  /** The model's consent reader, when there is a model with budget left. */
  private consentReader(): ConsentClassifier | undefined {
    const m = this.deps.model;
    if (!m?.consent || !this.deps.meter.canSpend()) return undefined;
    return { classify: (req) => m.consent!(req) };
  }

  private async apply(action: BuddyAction) {
    return this.deps.port.apply(action);
  }

  // ------------------------------------------------------------ entry points

  /** a. Greet with a name and one warm-up question (or welcome back on a rejoin). */
  async greet(): Promise<void> {
    if (this.stage !== "new") {
      await this.say(`Welcome back, ${this.friendName}!`);
      await this.resume();
      return;
    }
    // T-32b: joining a party that is already under way: a 30-second catch-up from the Board first.
    const st = this.deps.port.state();
    if (isMidSession(st, this.memberId)) return this.catchUpGreet();
    const draft = `Hi ${this.friendName}, I'm ${this.buddyName}, your buddy for this party. ${WARMUP}`;
    const line = this.clean(await this.ask((m) => m.chat({ ...this.ctx(), purpose: "greet", draft })), draft);
    this.set("warmup");
    await this.say(line.includes("?") ? line : draft);
  }

  /** The friend typed to their buddy. */
  async hear(text: string): Promise<void> {
    addTurn(this.rec, { who: "friend", text }, this.deps.maxTurns);
    switch (this.stage) {
      case "new":
      case "warmup":
        return this.afterWarmup(text);
      case "interview":
        return this.interview(text);
      case "consent":
        return this.consent(text);
      case "editing":
        return this.edit(text);
      case "reaction":
        return this.reaction(text);
      case "collect":
        return this.collect(text);
      case "offer":
        return this.offer(text);
      case "scope":
        return this.scopeAnswer(text);
      case "idle":
        return this.idle(text);
    }
  }

  // ------------------------------------------------------------ T-32b: mid-session join

  /** Hi, the catch-up, and an offer: an open lane or the playtester role (ideate: an idea or a vote). */
  private async catchUpGreet(): Promise<void> {
    const st = this.deps.port.state();
    const c = catchUp(st, this.memberId);
    note(this.rec, `Joined mid-session (${st.party.phase})`);
    await this.say(`Hi ${this.friendName}, ${this.buddyName} here. ${c.text}`);
    // Still picking an idea: the usual warm-up leads to their own pitch.
    this.set(c.playtester ? "offer" : "warmup");
  }

  /** The answer to the catch-up's offer. Anything else is ordinary chat. */
  private async offer(text: string): Promise<void> {
    const st = this.deps.port.state();
    const open = st.lanes.filter((l) => !l.ownerId || l.ownerId === "director");
    const lane = laneAsked(text, open.map((l) => ({ id: l.id, name: l.name }))) ?? laneAsked(text, st.lanes.map((l) => ({ id: l.id, name: l.name })));
    if (lane) {
      const claim = partyActions.get(st.party.id).claimLane;
      const r = claim ? claim(this.memberId, lane.id) : await this.apply({ type: "claimLane", input: { memberId: this.memberId, laneId: lane.id } });
      if (r.ok) {
        this.set("idle");
        note(this.rec, `Took the ${lane.name} lane`);
        await this.say(`Done: you direct ${lane.name} now. Its next tasks are yours to steer; tell me what you'd change.`);
      } else if (r.error?.code === "lane-taken") {
        await this.say(`Someone just took ${lane.name}. ${open.length > 1 ? `Still open: ${open.filter((l) => l.id !== lane.id).map((l) => l.name).join(", ")}.` : 'Say "playtester" to try each build first instead.'}`);
      } else {
        this.set("idle");
        await this.say(`I couldn't give you ${lane.name} (${r.error?.message ?? "not right now"}). You can tap Claim on the Board's Lanes, or say "playtester".`);
      }
      return;
    }
    if (wantsPlaytester(text)) {
      this.rec.data.role = "playtester";
      this.set("idle");
      note(this.rec, "Playtester");
      const built = st.party.phase === "play";
      await this.say(built ? "You're our playtester! Open the play link and tell me what feels off; I'll pass it to the group." : "You're our playtester! I'll ping you as soon as there's a build to try.");
      return;
    }
    this.set("idle");
    return this.idle(text);
  }

  // ------------------------------------------------------------ T-32b: scope creep

  /** A friend's request bigger than the GameSoul: the Producer offers a smaller version now or a later sprint. */
  private async scopeCheck(text: string): Promise<boolean> {
    const st = this.deps.port.state();
    if (st.party.phase === "lobby" || st.party.phase === "ideate") return false; // the Director parks creep in Later there
    const f = scopeFlag(text, scopeLog.soul(st.party.id));
    if (!f) return false;
    this.rec.data.scope = f;
    this.set("scope");
    await this.say(scopeQuestion(f));
    return true;
  }

  private async scopeAnswer(text: string): Promise<void> {
    const f = this.rec.data.scope;
    const choice = readScopeChoice(text);
    if (!f) {
      this.set("idle");
      return this.idle(text);
    }
    if (!choice) {
      await this.say(`Say "a" for the smaller version now (${f.smaller}), or "b" to park it for a later sprint.`);
      return;
    }
    const partyId = this.deps.port.state().party.id;
    scopeLog.record(partyId, { at: Date.now(), memberId: this.memberId, ask: f.ask, items: f.items, choice, ...(choice === "smaller" ? { smaller: f.smaller } : {}) });
    this.rec.data.scope = undefined;
    this.set("idle");
    note(this.rec, `Scope: ${f.items.join(", ")} -> ${choice}`);
    if (choice === "later") {
      await this.say(`Parked for a later sprint: ${f.items.join(", ")}. It's on the record, so it comes back when we plan the next one.`);
    } else if (choice === "dropped") {
      await this.say("OK, dropped. Tell me anything else you'd change.");
    } else {
      // The smaller version becomes their idea card (choosing it was the yes).
      const r = await this.apply({ type: "addCard", input: { authorId: this.memberId, kind: "idea", title: fit(`Smaller: ${f.smaller}`, 60), oneLine: fit(f.smaller, 200), links: [] } });
      if (r.ok) {
        const e = r.events.find((x) => x.type === "card-added");
        if (e && e.type === "card-added") this.rec.data.posted.push(e.cardId);
      }
      await this.say(r.ok ? `On the Board as an idea: ${f.smaller}. The rest is parked for later.` : `Noted: ${f.smaller}. I couldn't put it on the Board just now.`);
    }
  }

  /** d. Someone else's card landed on the Board: relay it when the friend is free. */
  async relay(card: Card): Promise<void> {
    if (card.authorId === this.memberId || card.kind === "objection") return;
    if (this.rec.data.queue.some((r) => r.cardId === card.id)) return;
    const authorName = card.authorId === "director" ? "The Director" : this.member(card.authorId)?.name ?? "A friend";
    this.rec.data.queue.push({ cardId: card.id, authorName, title: card.title, oneLine: card.oneLine, kind: card.kind });
    await this.flush();
  }

  /** f. A Board event or notice, explained in plain words. */
  async onEvent(e: BoardEvent): Promise<void> {
    if (e.type === "mode-set") return this.modeChanged();
    const tasks = this.deps.port.state().tasks;
    const text = explainEvent(e, (id) => tasks.find((t) => t.id === id)?.title);
    if (text) await this.say(text);
    if (e.type === "phase-started" && e.phase === "play" && this.rec.data.role === "playtester") {
      await this.say("You're our playtester: try it first and tell me the one thing you'd change.");
    }
  }

  async notice(n: NoticeInput): Promise<void> {
    await this.say(explainNotice(n));
  }

  /** Server-originated line (BuddyGateway.say). */
  async speak(text: string): Promise<void> {
    await this.say(text);
  }

  // ------------------------------------------------------------ warm-up and interview

  private async afterWarmup(text: string): Promise<void> {
    if (this.stage === "new") {
      // Spoke before the greeting: greet first, then treat this as the warm-up answer.
      this.set("warmup");
    }
    note(this.rec, `Warm-up answer: ${fit(text, 120)}`);
    const ack = this.clean(await this.ask((m) => m.chat({ ...this.ctx(), purpose: "ack-warmup", draft: "Love that.", text })), "Love that.", 200);
    await this.say(ack);
    if (this.otherLeader()) return this.startCollect();
    return this.startInterview();
  }

  private session(): FlowSession {
    const party = this.deps.port.state().party.id;
    const flowModel = this.deps.meter.canSpend() ? this.deps.model?.flowModel() : undefined;
    const s = new FlowSession(`games/party-${party}`, flowModel, this.rec.data.flow);
    // Inside a party, co-op and multiplayer pitches are expected (T-15).
    s.state.party = true;
    return s;
  }

  private async startInterview(): Promise<void> {
    this.rec.data.flow = undefined;
    this.set("interview");
    const s = this.session();
    this.rec.data.flow = s.state;
    await this.askQuestion(s);
  }

  private async askQuestion(s: FlowSession, lead = ""): Promise<void> {
    const q = await s.question();
    this.rec.data.flow = s.state;
    if (!q) return;
    await this.say([lead, renderQuestion(q)].filter(Boolean).join("\n"));
  }

  private async interview(text: string): Promise<void> {
    const s = this.session();
    const reply = await s.answer(text);
    this.rec.data.flow = s.state;
    if (reply.retry) return this.askQuestion(s, reply.note ?? "");
    if (reply.redirect) {
      // IP or scope: the flow offers an original take as the new default.
      await this.say(reply.redirect);
      return;
    }
    const lead = reply.note ?? "";
    if (s.state.current && IDEATE_STEPS.includes(s.state.current)) return this.askQuestion(s, lead);
    if (lead) await this.say(lead);
    return this.draftPitch();
  }

  // ------------------------------------------------------------ c. pitch card

  private answers() {
    const a = this.rec.data.flow?.answers ?? {};
    const vibe = VIBES.find((v) => v.id === a.vibe);
    const pitch = String(a.pitch ?? vibe?.pitch ?? "A small game you can finish in one sitting.");
    const genre = genreById(String(a.genre ?? ""))?.label ?? String(a.genre ?? "");
    const coreLoop = String(a.coreLoop ?? "");
    const mechanics = Array.isArray(a.mechanics) ? a.mechanics : a.mechanics ? [String(a.mechanics)] : [];
    return { pitch, genre, coreLoop, mechanics };
  }

  private async draftPitch(): Promise<void> {
    const a = this.answers();
    note(this.rec, `Pitch: ${fit(a.pitch, 160)}`);
    const fromModel = await this.ask((m) => m.writePitch(a));
    const card = keepGenre(checkCard(fromModel) ?? fallbackPitch(a), a.pitch);
    const leader = this.otherLeader();
    const draft: Draft = leader
      ? { kind: "idea", title: card.title, oneLine: card.oneLine, links: [{ kind: "member", value: leader.id }], then: "collect", purpose: "idea" }
      : { kind: "pitch", title: card.title, oneLine: card.oneLine, links: [], then: "idle", purpose: "pitch" };
    await this.showDraft(draft);
  }

  private async showDraft(draft: Draft): Promise<void> {
    this.rec.data.draft = draft;
    this.rec.data.proposed = undefined; // a typed line is only good for the very next reply
    this.rec.data.asks = 1;
    this.rec.data.simpler = false;
    this.set("consent");
    const what: Record<Draft["purpose"], string> = {
      pitch: "Here's your pitch card:",
      idea: this.otherLeader() ? `Here's your idea, as a card for ${this.otherLeader()!.name}:` : "Here's your idea as a card:",
      addon: `Here's your add-on${draft.aboutTitle ? ` for "${draft.aboutTitle}"` : ""}:`,
      objection: `Here's your worry${draft.aboutTitle ? ` about "${draft.aboutTitle}"` : ""}:`,
    };
    await this.say(`${what[draft.purpose]}\n"${draft.title}": ${draft.oneLine}\nMay I post this to the Board?`, CONSENT_CHOICES);
  }

  private async consent(text: string): Promise<void> {
    const draft = this.rec.data.draft;
    if (!draft) {
      this.set("idle");
      return this.idle(text);
    }
    if (isDrop(text)) return this.drop(draft);
    const c = readConsent(text);
    if (c === "yes") return this.post(draft);
    if (isUndo(text)) return this.undo(draft, text);
    // A request to change it ("call it Moon Farm", "no, make it about dragons") goes to editing.
    // "yes and add dragons", "love it, but make it about cats": the change is heard, not dropped.
    if (mentionsChange(text)) return this.edit(text);
    if (c === "no") {
      this.rec.data.proposed = undefined;
      this.set("editing");
      await this.say(`No problem, nothing's posted. What should I change? (Or say "drop it".)`);
      return;
    }
    // A question gets an answer and the same ask again. Never post.
    if (isQuestion(text)) {
      this.rec.data.asks++;
      await this.say(
        `${this.phaseLine()} The Board is where everyone's cards go so the group can vote; nothing goes there unless you say yes.\n${cardLine(draft)}\nMay I post this to the Board? Yes, no, or tell me what to change.`,
        CONSENT_CHOICES,
      );
      return;
    }
    // Anything else: the Haiku classifier reads it (T-16). Code still decides: a hedged
    // "yes" is unsure (consent.ts), and without a model nothing is ever posted from here.
    const read = await decideConsent({ question: "May I post this to the Board?", reply: text, about: "posts this card on the shared Board for the whole party" }, this.consentReader());
    if (read.answer === "yes") return this.post(draft);
    if (read.answer === "no") {
      this.rec.data.proposed = undefined;
      this.set("editing");
      await this.say(`No problem, nothing's posted. What should I change? (Or say "drop it".)`);
      return;
    }
    if (read.via === "model" && !this.rec.data.simpler) {
      // Unsure: ask once more, in simpler words.
      this.rec.data.simpler = true;
      this.rec.data.asks++;
      await this.say(`Sorry, I'm not sure what you meant. Should I put "${draft.title}" on the Board? Just say yes or no.`, CONSENT_CHOICES);
      return;
    }
    // Still unsure, or no model ("I love it, post it", "keep it"): ask again, showing the whole card. Never post.
    this.rec.data.asks++;
    await this.say(`Just checking, this card:\n${cardLine(draft)}\nMay I post it to the Board? Yes, or no to change it.`, CONSENT_CHOICES);
  }

  /** Back to the previous version ("undo") or the first one ("the original"), shown for a fresh yes. */
  private async undo(draft: Draft, text: string): Promise<void> {
    const wantsOriginal = /\b(original|first)\b/i.test(text);
    const back = (wantsOriginal ? draft.original : draft.prev ?? draft.original) ?? undefined;
    if (!back || (back.title === draft.title && back.oneLine === draft.oneLine)) {
      this.set("consent");
      await this.say(`That's still the first version:\n${cardLine(draft)}\nMay I post it to the Board? Yes or no.`, CONSENT_CHOICES);
      return;
    }
    return this.showDraft({ ...draft, ...back, prev: undefined, original: draft.original });
  }

  /**
   * The friend said no, or asked for a change. The draft only changes on a
   * concrete request: a rename to a real name, a model rewrite of a change
   * ("make it about dragons"), or a line in their own words after they confirm
   * "Use this as the new line?". Without a model the buddy never guesses a rewrite: it asks for the
   * new line in full. A yes, "keep it" or "undo" re-shows a card for a fresh
   * yes; nothing is ever posted from here.
   */
  private async edit(text: string): Promise<void> {
    const draft = this.rec.data.draft;
    if (!draft) {
      this.set("idle");
      return this.idle(text);
    }
    this.set("editing");
    // A line the friend wrote is only used after "Use this as the new line?" gets a yes.
    const proposed = this.rec.data.proposed;
    this.rec.data.proposed = undefined;
    if (proposed !== undefined) {
      const versions = { prev: { title: draft.title, oneLine: draft.oneLine }, original: draft.original ?? { title: draft.title, oneLine: draft.oneLine } };
      const confirms = /^(?:yes|yeah|yep|ok|okay|sure|use (?:it|that|this)|that one|that's it|thats it)\b/i.test(text.trim());
      if (readConsent(text) === "yes" || (confirms && !mentionsChange(text) && !/\b(but|except|if|unless)\b/i.test(text))) {
        return this.showDraft({ ...draft, oneLine: proposed, ...versions });
      }
      if (confirms) {
        // "yes, and add a cat": their line is the base, and the change is applied on top of it (or asked for).
        const base = { ...draft, oneLine: proposed, ...versions };
        const isPitch = draft.purpose === "pitch" || draft.purpose === "idea";
        const fromModel = isPitch
          ? checkCard(await this.ask((m) => m.writePitch({ ...this.answers(), change: text, current: { title: draft.title, oneLine: proposed } })))
          : null;
        if (fromModel) return this.showDraft({ ...base, ...fromModel, prev: { title: draft.title, oneLine: proposed } });
        await this.say(`I used your line. For the other change, tell me the whole new line and I'll swap it in.`);
        return this.showDraft(base);
      }
    }
    if (isDrop(text)) return this.drop(draft);
    if (isUndo(text)) return this.undo(draft, text);
    const ip = findIp(text);
    if (ip) {
      await this.say(`I can't put "${ip.name}" on a card: we keep everything original. How about: ${ip.take} Tell me what to change, in your own words.`);
      return;
    }
    const help = async () =>
      this.say(`Tell me the new line in full (like "A cozy game where a sleepy dragon bakes bread"), or a new name ("call it Moon Farm"). Or say "keep it" or "drop it".`);
    const rename = renameOf(text);
    const change = rename === null ? (changeOf(text) ?? (mentionsChange(text) ? text : null)) : null;
    const isPitch = draft.purpose === "pitch" || draft.purpose === "idea";
    let card: { title: string; oneLine: string } | null = null;
    if (rename !== null) {
      card = { title: fit(rename.charAt(0).toUpperCase() + rename.slice(1), 60), oneLine: draft.oneLine };
    } else if (change !== null) {
      // A change request (also "ok, make it about dragons"): only a model can rewrite the line.
      const cur = { title: draft.title, oneLine: draft.oneLine };
      const fromModel = isPitch
        ? checkCard(await this.ask((m) => m.writePitch({ ...this.answers(), change: text, current: cur })))
        : null;
      if (!fromModel) return help();
      card = fromModel;
    } else if (/^(?:yes|yeah|yep|ok|okay|sure)\b.*\b(but|except|if|unless|though|only)\b/i.test(text.trim())) {
      // "yes but shorter": a change we can't apply without more words.
      return help();
    } else if (readConsent(text) === "yes" || isKeep(text) || /^(?:yes|yeah|yep|ok|okay|sure)\b/i.test(text.trim()) || /\b(original|old one|as is|post it|already|it's fine|its fine|that's ok|thats ok|it's good|its good)\b/i.test(text)) {
      // A yes or "keep it" (in any words) re-shows the card as it is, for a fresh yes.
      return this.showDraft(draft);
    } else if (text.trim().split(/\s+/).length >= 4 && !text.includes("?") && readConsent(text) !== "no") {
      // Maybe a new line in their own words, maybe chatter: ask before using it.
      const line = fit(text.charAt(0).toUpperCase() + text.slice(1), 200);
      this.rec.data.proposed = line;
      await this.say(`Use this as the new line?\n"${line}"\nYes, or tell me something else.`);
      return;
    } else {
      return help();
    }
    let next: Draft = { ...draft, ...card, prev: { title: draft.title, oneLine: draft.oneLine }, original: draft.original ?? { title: draft.title, oneLine: draft.oneLine } };
    // A title that inherited a named game (from the card it reacts to) is rebuilt, or the card could never post.
    if (findIp(next.title)) next = { ...next, title: draft.purpose === "objection" ? "A worry" : "An add-on", aboutTitle: undefined };
    await this.showDraft(next);
  }

  private async drop(draft: Draft): Promise<void> {
    this.rec.data.draft = undefined;
    if (draft.purpose === "pitch" || draft.purpose === "idea") this.rec.data.dropped = draft;
    this.set(draft.then);
    await this.say(`Okay, dropped it. Nothing was posted.${this.rec.data.dropped === draft ? ` (Say "bring my pitch back" if you change your mind.)` : ""}`);
    await this.afterCard();
  }

  private async post(draft: Draft): Promise<void> {
    // Belt and braces: the draft was checked when made, check again before it leaves.
    const ip = findIp(`${draft.title} ${draft.oneLine}`);
    if (ip) {
      this.set("editing");
      await this.say(`I can't post a card that names "${ip.name}". Tell me the idea in your own words and I'll redo it.`);
      return;
    }
    const res = await this.apply({
      type: "addCard",
      input: { authorId: this.memberId, kind: draft.kind, title: draft.title, oneLine: draft.oneLine, links: draftLinks(draft) },
    });
    this.rec.data.draft = undefined;
    this.set(draft.then);
    if (!res.ok) {
      await this.say(`I couldn't post it. ${explainNotice({ code: res.error.code, text: res.error.message })}`);
      return this.afterCard();
    }
    const added = res.events.find((e) => e.type === "card-added");
    const id = added && added.type === "card-added" ? added.cardId : undefined;
    if (id) this.rec.data.posted.push(id);
    note(this.rec, `Posted ${draft.kind} "${draft.title}"${id ? ` (${id})` : ""}`);
    const tail = draft.purpose === "pitch" ? " I'll tell you when the others' ideas land." : "";
    await this.say(`Posted!${tail}`);
    await this.afterCard();
  }

  /** After a card is posted or dropped: re-prompt in collect mode, then relay anything waiting. */
  private async afterCard(): Promise<void> {
    if (this.rec.data.queue.length) return this.flush();
    if (this.stage === "collect") {
      const leader = this.otherLeader();
      await this.say(`Anything else for ${leader?.name ?? "the leader"}? (Or "that's all".)`);
    }
  }

  // ------------------------------------------------------------ d. relay and reactions

  private async flush(): Promise<void> {
    if (this.stage !== "idle" && this.stage !== "collect") return;
    const item = this.rec.data.queue.shift();
    if (!item) return;
    const plain = item.oneLine;
    const summary = this.clean(
      await this.ask((m) => m.summarizeCard({ ...this.ctx(), authorName: item.authorName, title: item.title, oneLine: item.oneLine })),
      fit(plain, 200),
      240,
    );
    this.rec.data.reactingTo = { ...item, then: this.stage };
    this.set("reaction");
    const what = item.kind === "merged" ? "merged some ideas into" : "posted";
    await this.say(`${item.authorName} ${what} "${item.title}". ${summary}\nQuick reaction? Say "love it", "not for me", or tell me a worry or something to add.`, REACTION_CHOICES);
  }

  private async reaction(text: string): Promise<void> {
    const about = this.rec.data.reactingTo;
    if (!about) {
      this.set("idle");
      return this.idle(text);
    }
    const back = async (line: string) => {
      this.rec.data.reactingTo = undefined;
      this.set(about.then);
      await this.say(line);
      await this.afterCard();
    };
    if (isQuestion(text)) {
      await this.say(`It's ${about.authorName}'s card: "${about.title}": ${about.oneLine}\nNothing is decided yet. Love it, not for you, or a worry?`, REACTION_CHOICES);
      return;
    }
    const quick = quickReaction(text);
    let intent: RouteIntent | "skip";
    let point: string | null | undefined;
    if (quick) intent = quick;
    else {
      const r = await this.ask((m) => m.route({ ...this.ctx(), text, situation: "reaction", aboutCard: { title: about.title, oneLine: about.oneLine } }));
      intent = r?.intent ?? guessIntent(text, "reaction");
      point = r?.point;
    }
    // The router heard a like or dislike AND a point ("love it, add dragons"): the point becomes a card, not a lost vote.
    if ((intent === "up" || intent === "down") && !quick) {
      // A point the router missed ("love it but it should be shorter") is still a point.
      if (!point && (mentionsChange(text) || /\b(but|though|too|should|needs?)\b/i.test(text))) point = stripLead(text);
      if (point && point.trim().length >= 3) intent = intent === "up" ? "addon" : "objection";
    }
    if (intent === "up" || intent === "down") {
      // The reaction itself is the friend's own vote, in their words.
      const value = intent === "up" ? 1 : -1;
      const res = await this.apply({ type: "vote", input: { memberId: this.memberId, cardId: about.cardId, value } });
      if (!res.ok) return back(`I couldn't vote on it. ${explainNotice({ code: res.error.code, text: res.error.message })}`);
      note(this.rec, `Voted ${value > 0 ? "+1" : "-1"} on "${about.title}"`);
      return back(value > 0 ? `Done: I gave "${about.title}" a +1.` : `Got it: I marked "${about.title}" as not for you.`);
    }
    if (intent === "status") {
      await this.say(`${this.phaseLine()} And "${about.title}": love it, not for you, or a worry?`);
      return;
    }
    if (intent === "objection" || intent === "addon" || intent === "idea") {
      if (point && findIp(point) && !findIp(text)) point = null; // the router added a name the friend never typed
      const ip = findIp(text);
      if (ip) {
        await this.say(`I can't put "${ip.name}" on a card: we keep everything original. Could you say it in your own words?`);
        return;
      }
      const line = fit(clean(point, stripLead(text)), 200);
      const leader = this.otherLeader();
      const links: CardLink[] = [{ kind: "card", value: about.cardId }, ...(leader ? [{ kind: "member" as const, value: leader.id }] : [])];
      this.rec.data.reactingTo = undefined;
      const isWorry = intent === "objection";
      const draft: Draft = {
        kind: isWorry ? "objection" : "idea",
        title: findIp(about.title) ? (isWorry ? "A worry" : "An add-on") : fit(`${isWorry ? "Worry about" : "Add to"} ${about.title}`, 60),
        oneLine: line,
        links,
        then: about.then,
        purpose: isWorry ? "objection" : "addon",
        aboutTitle: findIp(about.title) ? undefined : about.title,
      };
      this.set(about.then);
      return this.showDraft(draft);
    }
    return back("Okay, I'll leave that one.");
  }

  // ------------------------------------------------------------ e. leader mode

  private async startCollect(): Promise<void> {
    const leader = this.otherLeader();
    this.set("collect");
    await this.say(
      `${leader?.name ?? "The leader"} is leading this game, so I'll collect your add-ons and worries and pass them on as cards. Anything you'd add, or anything that worries you?`,
    );
    await this.flush();
  }

  private async collect(text: string): Promise<void> {
    if (isDone(text)) {
      this.set("idle");
      await this.say("Got it. I'll keep you posted.");
      return;
    }
    const r = await this.ask((m) => m.route({ ...this.ctx(), text, situation: "collect" }));
    const intent = r?.intent ?? guessIntent(text, "collect");
    if (intent === "done") {
      this.set("idle");
      await this.say("Got it. I'll keep you posted.");
      return;
    }
    if (intent === "status") {
      await this.say(this.phaseLine());
      return;
    }
    if (intent === "up" || intent === "down") {
      const pt = r?.point && r.point.trim().length >= 3 ? r.point : mentionsChange(text) || /\b(but|though|too|should|needs?)\b/i.test(text) ? stripLead(text) : null;
      if (pt) return this.draftFree(text, intent === "down", pt, "collect");
    }
    if (intent === "smalltalk" || intent === "up" || intent === "down") {
      const line = this.clean(await this.ask((m) => m.chat({ ...this.ctx(), purpose: "smalltalk", draft: "Ha, noted.", text })), "Ha, noted.", 300);
      await this.say(`${line} Anything to add for ${this.otherLeader()?.name ?? "the leader"}, or a worry? (Or "that's all".)`);
      return;
    }
    return this.draftFree(text, intent === "objection", r?.point, "collect");
  }

  private async modeChanged(): Promise<void> {
    const leader = this.otherLeader();
    if (leader && this.stage === "idle") return this.startCollect();
    if (!leader && this.stage === "collect") {
      this.set("idle");
      await this.say("We're back to everyone pitching. Tell me any idea and I'll make it a card.");
    }
  }

  // ------------------------------------------------------------ idle chat

  private async idle(text: string): Promise<void> {
    // T-32b: "I'll be the playtester" (the Board's catch-up button) works any time after ideate.
    const phase = this.deps.port.state().party.phase;
    if (phase !== "lobby" && phase !== "ideate" && wantsPlaytester(text) && this.rec.data.role !== "playtester") return this.offer(text);
    const dropped = this.rec.data.dropped;
    if (dropped && /\b(pitch|card|idea)\b/i.test(text) && /\b(back|again|restore|redo|undo|bring)\b/i.test(text)) {
      this.rec.data.dropped = undefined;
      return this.showDraft({ ...dropped, then: this.stage === "collect" ? "collect" : dropped.then });
    }
    const r = await this.ask((m) => m.route({ ...this.ctx(), text, situation: "idle" }));
    const intent = r?.intent ?? guessIntent(text, "idle");
    if (intent === "status") {
      await this.say(this.phaseLine());
      return;
    }
    if (intent !== "objection" && (intent !== "smalltalk" || /\b(add|make it|let'?s|can we|could we|should|want|need)\b/i.test(text)) && (await this.scopeCheck(text))) return;
    if (intent === "idea" || intent === "addon" || intent === "objection") {
      return this.draftFree(text, intent === "objection", r?.point, "idle");
    }
    const line = this.clean(await this.ask((m) => m.chat({ ...this.ctx(), purpose: "smalltalk", draft: "Ha, noted. Got an idea for the game? I'll turn it into a card.", text })), "Ha, noted. Got an idea for the game? I'll turn it into a card.", 300);
    await this.say(line);
  }

  /** An idea or worry in the friend's own words, as a card that waits for consent. */
  private async draftFree(text: string, worry: boolean, point: string | null | undefined, then: "idle" | "collect"): Promise<void> {
    if (point && findIp(point) && !findIp(text)) point = null; // the router added a name the friend never typed
    const ip = findIp(text);
    if (ip) {
      await this.say(`I can't put "${ip.name}" on a card: we keep everything original. How about: ${ip.take} Say it in your own words and I'll card it.`);
      return;
    }
    const line = fit(clean(point, stripLead(text)), 200);
    const leader = this.otherLeader();
    const draft: Draft = {
      kind: worry ? "objection" : "idea",
      title: fit(`${worry ? "Worry" : "Idea"}${leader ? ` for ${leader.name}` : ""}: ${line}`, 60),
      oneLine: line,
      links: leader ? [{ kind: "member", value: leader.id }] : [],
      then,
      purpose: worry ? "objection" : "idea",
    };
    await this.showDraft(draft);
  }

  private phaseLine(): string {
    const phase = this.deps.port.state().party.phase;
    return explainEvent({ type: "phase-started", phase, previous: phase }) ?? "We're getting started.";
  }

  /** On a rejoin, pick up where we left off. */
  private async resume(): Promise<void> {
    const d = this.rec.data;
    if (this.stage === "warmup") return void (await this.say(WARMUP));
    if (this.stage === "interview") return this.askQuestion(this.session());
    if ((this.stage === "consent" || this.stage === "editing") && d.draft) return this.showDraft(d.draft);
    if (this.stage === "reaction" && d.reactingTo) {
      await this.say(`You were about to react to "${d.reactingTo.title}": love it, not for you, or a worry?`);
      return;
    }
    if (this.stage === "collect") return this.startCollect();
    if (this.stage === "scope" && d.scope) return void (await this.say(scopeQuestion(d.scope)));
    if (this.stage === "offer") return this.catchUpGreet();
    await this.flush();
  }
}

// ------------------------------------------------------------ pure helpers

function clean(point: string | null | undefined, text: string): string {
  const p = point?.trim();
  return p && p.length >= 3 && !findIp(p) ? p : text;
}

/**
 * UI-2: quick replies for the buddy's yes/no questions. The client adds "Say it my way" itself.
 * Each one is read by the same code as typed words (words.ts), so a tap never needs the model.
 */
export const CONSENT_CHOICES = ["Yes, post it", "Change something", "Drop it"] as const;
export const REACTION_CHOICES = ["Love it", "Not for me"] as const;

/** Text a question for chat: the question, lettered options, and the recommended default with its why. */
export function renderQuestion(q: Question): string {
  const lines = [q.text];
  if (q.options?.length) lines.push(...q.options.map((o, i) => `${String.fromCharCode(97 + i)}) ${o.label}`));
  const rec = q.recommendedLabel ?? (q.recommendedList ? q.recommendedList.join("; ") : q.recommended);
  if (q.step === "pitch") lines.push(`(Not sure? Say "I don't know" and I'll show you 4 vibes.)`);
  else lines.push(`(Not sure? Say "ok" for: ${rec.replace(/[.!\s]+$/, "")}. ${q.why})`);
  return lines.join("\n");
}

/** A card as shown in chat. */
export function cardLine(d: { title: string; oneLine: string }): string {
  return `"${d.title}": ${d.oneLine}`;
}

/** A model-written card, kept only if it fits the Board and the guardrails. */
export function checkCard(c: { title: string; oneLine: string } | null): { title: string; oneLine: string } | null {
  if (!c) return null;
  const title = c.title?.replace(/\s+/g, " ").trim().replace(/^"|"$/g, "");
  const oneLine = c.oneLine?.replace(/\s+/g, " ").trim();
  if (!title || !oneLine || title.length > 60 || oneLine.length < 10 || oneLine.length > 200) return null;
  if (findIp(`${title} ${oneLine}`) || findCreep(oneLine, { party: true }).length) return null;
  return { title, oneLine };
}

/** The built-in card when there is no model (or its card failed the checks). */
export function fallbackPitch(a: { pitch: string; coreLoop: string }): { title: string; oneLine: string } {
  // "A cozy game where you grow mushrooms" -> "Cozy game": the head before the first clause.
  const head = a.pitch
    .replace(/^(i want to make|i'd like to make|let's make|make)\s+/i, "")
    .replace(/^(a|an|the)\s+/i, "")
    .replace(/[.!?]+$/, "")
    .split(/\s+(?:where|that|who|which|in which|with|about|but|and|in|on|for|set)\s+|[,;:]/i)[0];
  const t = head.split(/\s+/).slice(0, 5).join(" ");
  const title = fit(t.charAt(0).toUpperCase() + t.slice(1), 60);
  return { title, oneLine: fit(a.pitch, 200) };
}

export { STEP_ORDER };

/** A draft's typed links; a draft saved before protocol 2 had string refs (`card:<id>`, `to:<memberId>`). */
export function draftLinks(draft: { links?: CardLink[]; refs?: string[] }): CardLink[] {
  if (draft.links) return draft.links;
  return (draft.refs ?? []).flatMap((r): CardLink[] => {
    const m = /^(card|to):(.+)$/.exec(r);
    return m ? [{ kind: m[1] === "to" ? "member" : "card", value: m[2] }] : [];
  });
}


/**
 * T-96 (strict run 8): the genre the friend's own words name stays on their card. A live
 * model rewrote "a space station arena" as "a hop-and-stomp game", and the Director, who
 * reads the cards, picked the platformer kit. Adds the genre in plain words when the
 * card's text no longer names it; otherwise the card is returned unchanged.
 */
export function keepGenre<C extends { title: string; oneLine: string }>(card: C, friendWords: string): C {
  const theirs = detectGenre(friendWords);
  if (!theirs || detectGenre(`${card.title}. ${card.oneLine}`)?.id === theirs.id) return card;
  const tag = ` (${theirs.label.split(" (")[0]})`;
  return { ...card, oneLine: `${card.oneLine.slice(0, 280 - tag.length).replace(/[.!\s]+$/, "")}${tag}` };
}
