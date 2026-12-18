import type { ChatEntry } from "../../lib/partyState";

/** UI-2: the dock header's mood dot. */
export type BuddyMood = "needs-you" | "thinking" | "ready";

export const MOOD_LABEL: Record<BuddyMood, string> = {
  "needs-you": "Needs you",
  thinking: "Thinking…",
  ready: "Listening",
};

/**
 * The buddy's newest line, when it is a question still waiting for me: it came
 * after my last message, it asks something (chips, or ends with "?"), and
 * nothing else came after it except "Posted to Board" previews.
 */
export function openQuestion(chat: readonly ChatEntry[]): ChatEntry | undefined {
  for (let i = chat.length - 1; i >= 0; i--) {
    const m = chat[i]!;
    if (m.from === "board") continue;
    if (m.from === "me") return undefined;
    return m.choices || /\?\s*(\(.*\))?\s*$/.test(m.text.trim()) ? m : undefined;
  }
  return undefined;
}

export function buddyMood(chat: readonly ChatEntry[], typing: boolean): BuddyMood {
  if (typing) return "thinking";
  return openQuestion(chat) ? "needs-you" : "ready";
}
