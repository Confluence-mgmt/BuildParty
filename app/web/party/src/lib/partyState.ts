import type { BoardState, PartyGame, ServerMessage, Session, WorldReload } from "@buildparty/protocol";
import { applyPatch } from "./patch";

export interface ChatEntry {
  id: number;
  from: "me" | "buddy";
  text: string;
  buddyName?: string;
}

export interface Notice {
  id: number;
  level: "info" | "warn" | "error";
  text: string;
  code?: string;
}

export interface PartyView {
  /** connecting until joined; stale after a seq gap until a full state arrives. */
  status: "connecting" | "connected" | "stale" | "error";
  me?: string;
  board?: BoardState;
  /** The agents' state outside the Board: realize vote, styles, plan approval, build and play link. */
  session?: Session;
  /** T-22: the party's live game world, when one was started. */
  game?: PartyGame;
  /** T-20b: the newest hot reload of the world (reloading, then reloaded or reload_failed). */
  reload?: WorldReload & { id: number };
  seq: number;
  chat: ChatEntry[];
  buddyTyping: boolean;
  notices: Notice[];
  error?: string;
}

export type PartyAction =
  | { type: "connected"; me: string }
  | { type: "server"; msg: ServerMessage }
  | { type: "chat-sent"; text: string }
  | { type: "typing-timeout" }
  | { type: "disconnected"; reason: string }
  | { type: "dismiss-notice"; id: number };

export function initialView(): PartyView {
  return { status: "connecting", seq: 0, chat: [], buddyTyping: false, notices: [] };
}

let counter = 0;
const nextId = () => ++counter;

export function reducePartyView(view: PartyView, action: PartyAction): PartyView {
  switch (action.type) {
    case "connected":
      return { ...view, me: action.me, status: view.status === "stale" ? "stale" : "connected", error: undefined };
    case "chat-sent":
      return { ...view, buddyTyping: true, chat: [...view.chat, { id: nextId(), from: "me", text: action.text }] };
    case "typing-timeout":
      return { ...view, buddyTyping: false };
    case "disconnected":
      return { ...view, status: "error", error: action.reason };
    case "dismiss-notice":
      return { ...view, notices: view.notices.filter((n) => n.id !== action.id) };
    case "server":
      return onServer(view, action.msg);
  }
}

function onServer(view: PartyView, msg: ServerMessage): PartyView {
  switch (msg.type) {
    case "state": {
      if (msg.full) return { ...view, board: msg.full, seq: msg.seq, status: "connected" };
      // Before the first full state there is nothing to patch: wait for it.
      if (!view.board) return view;
      if (msg.seq !== view.seq + 1) return { ...view, status: "stale" };
      try {
        return { ...view, board: applyPatch(view.board, msg.patch ?? []), seq: msg.seq };
      } catch {
        return { ...view, status: "stale" };
      }
    }
    case "buddy-say":
      if (view.me && msg.memberId !== view.me) return view;
      return {
        ...view,
        buddyTyping: false,
        chat: [...view.chat, { id: nextId(), from: "buddy", text: msg.text, buddyName: msg.buddyName }],
      };
    case "notice":
      return {
        ...view,
        notices: [...view.notices.slice(-4), { id: nextId(), level: msg.level, text: msg.text, code: msg.code }],
      };
    case "session":
      return { ...view, session: msg.session };
    case "game":
      return { ...view, game: msg.game ?? undefined };
    case "world":
      return { ...view, reload: { ...msg.reload, id: nextId() } };
    case "welcome":
      // Handled by the connection (who am I, the rejoin token).
      return view;
  }
}

// UI-1: seat colours come from the party state (a member's seat is their place in the party).
export { SEAT_COLOURS, SEAT_COLOUR_NAMES, seatColour, seatColourOf, seatIndexOf } from "./seatColour";
