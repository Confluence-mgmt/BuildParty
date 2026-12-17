// Notices in plain words: phase changes, gate failures and Board errors. Kept
// deterministic (no model call): these must be right and cheap every time.
import type { BoardEvent, NoticeInput } from "./types.ts";

const PHASES: Record<string, string> = {
  lobby: "We're in the lobby, waiting for everyone to arrive.",
  ideate: "We're dreaming up ideas now. Tell me yours and I'll turn it into a card for the group.",
  realize: "The group picked a direction. Now we're deciding how it looks, sounds and plays, and who directs which part.",
  implement: "The plan is approved, so the AI studio is building the game now. I'll tell you how it goes.",
  play: "The game is ready to play. Try it and tell me what you'd change.",
};

const GATES: Record<string, string> = {
  build: "the game didn't start up cleanly",
  playtest: "the quick automatic playtest found a problem",
  reviewer: "the reviewer said it doesn't match the plan or the look yet",
};

const CODES: Record<string, string> = {
  "not-allowed": "Only the host (or the leader) can do that.",
  "party-full": "The party is full: 6 friends is the most.",
  "lane-taken": "Someone else already directs that part of the game.",
  "not-owner": "That part of the game belongs to someone else.",
  "plan-not-approved": "Building starts once the host approves the plan.",
  "empty-plan": "There's no plan to approve yet.",
  "gates-not-passed": "That task isn't finished: it still has to pass its checks.",
  "path-conflict": "Two parts of the game wanted the same file at once; one will wait its turn.",
  "bad-transition": "That step can't happen yet: we're not at that point.",
  "unknown-card": "I couldn't find that card. It may have been merged into another one.",
  "unknown-member": "I couldn't find that friend in the party.",
  "rate-limited": "Whoa, lots of messages at once. Give it a second and try again.",
  "invalid-input": "That didn't quite work. Mind trying again?",
};

/** A Board event the friend should hear about, in plain words, or null. */
export function explainEvent(e: BoardEvent, taskTitle?: (id: string) => string | undefined): string | null {
  if (e.type === "phase-started") return PHASES[e.phase] ?? null;
  if (e.type === "task-status" && e.status === "failed") {
    const t = taskTitle?.(e.taskId);
    return `Heads up: a build step${t ? ` ("${t}")` : ""} didn't pass its checks, so it never reached the live world. The studio is fixing it; if that keeps failing, the host can roll back to the last version that worked (Versions).`;
  }
  if (e.type === "plan-approved") return "The plan is approved. Building starts now.";
  return null;
}

/** A server notice in plain words. */
export function explainNotice(n: NoticeInput): string {
  const gate = /^gate-(build|playtest|reviewer)-fail(ed)?$/.exec(n.code ?? "");
  if (gate) return `Heads up: ${GATES[gate[1]]}. The studio is fixing it; nothing for you to do.`;
  if (n.code && n.code.startsWith("phase-")) {
    const p = PHASES[n.code.slice("phase-".length)];
    if (p) return p;
  }
  if (n.code && CODES[n.code]) return CODES[n.code];
  // Unknown codes: pass the server's own text, which is already for people.
  return n.text;
}
