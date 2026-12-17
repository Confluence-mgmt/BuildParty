import { useId, useState, type ReactNode } from "react";
import type { ClientMessage } from "@buildparty/protocol";
import type { PartyView } from "../lib/partyState";
import { BoardPanel } from "./BoardPanel";
import { ChatPanel } from "./ChatPanel";
import { NowPanel, PhaseBanner } from "./NowPanel";
import { PartyPanel } from "./PartyPanel";
import type { WorldsApi } from "../net/worlds";

export type Layout = "phone" | "desktop";
type TabKey = "chat" | "board" | "party";
const TABS: { key: TabKey; label: string }[] = [
  { key: "chat", label: "Buddy chat" },
  { key: "board", label: "Board" },
  { key: "party", label: "Party" },
];

export interface PartyScreenProps {
  view: PartyView;
  send: (msg: ClientMessage) => void;
  layout: Layout;
  inviteUrl?: string;
  onDismissNotice?: (id: number) => void;
  onRetry?: () => void;
  /** "Continue a world" (T-24); omitted in tests and the mock. */
  worlds?: WorldsApi;
}

/** The lobby: Board, buddy chat and party panel; pure over the view. */
export function PartyScreen({ view, send, layout, inviteUrl, onDismissNotice, onRetry, worlds }: PartyScreenProps) {
  const [tab, setTab] = useState<TabKey>("chat");
  const id = useId();
  const board = view.board;
  if (!board) {
    return (
      <div className="screen loading">
        <Notices view={view} onDismiss={onDismissNotice} onRetry={onRetry} />
        <p>{view.status === "error" ? "Could not reach the party." : "Joining the party…"}</p>
      </div>
    );
  }
  const me = view.me;
  const buddyName = board.members.find((m) => m.id === me)?.buddy.name ?? "your buddy";
  const panels: Record<TabKey, ReactNode> = {
    chat: <ChatPanel buddyName={buddyName} chat={view.chat} typing={view.buddyTyping} send={send} />,
    board: (
      <>
        <NowPanel board={board} me={me} session={view.session} send={send} />
        <BoardPanel board={board} me={me} send={send} />
      </>
    ),
    party: <PartyPanel board={board} me={me} send={send} inviteUrl={inviteUrl} game={view.game} worlds={worlds} />,
  };

  if (layout === "desktop") {
    return (
      <div className="screen desktop">
        <Notices view={view} onDismiss={onDismissNotice} onRetry={onRetry} />
        <PhaseBanner board={board} me={me} session={view.session} send={send} />
        <div className="columns">
          <aside aria-label="Party" className="col col-party">
            {panels.party}
          </aside>
          <main aria-label="Board" className="col col-board">
            {panels.board}
          </main>
          <aside aria-label="Buddy chat" className="col col-chat">
            <h2 className="col-title">Chat with {buddyName}</h2>
            {panels.chat}
          </aside>
        </div>
      </div>
    );
  }

  const move = (dir: 1 | -1) => {
    const i = TABS.findIndex((t) => t.key === tab);
    const next = TABS[(i + dir + TABS.length) % TABS.length]!;
    setTab(next.key);
    document.getElementById(`${id}-tab-${next.key}`)?.focus();
  };

  return (
    <div className="screen phone">
      <Notices view={view} onDismiss={onDismissNotice} onRetry={onRetry} />
      <PhaseBanner board={board} me={me} session={view.session} send={send} />
      <div
        role="tablist"
        aria-label="Party views"
        className="tabs"
        onKeyDown={(e) => {
          if (e.key === "ArrowRight") move(1);
          if (e.key === "ArrowLeft") move(-1);
        }}
      >
        {TABS.map((t) => (
          <button
            key={t.key}
            id={`${id}-tab-${t.key}`}
            type="button"
            role="tab"
            aria-selected={tab === t.key}
            aria-controls={`${id}-panel`}
            tabIndex={tab === t.key ? 0 : -1}
            onClick={() => setTab(t.key)}
          >
            {t.label}
          </button>
        ))}
      </div>
      <section id={`${id}-panel`} role="tabpanel" aria-labelledby={`${id}-tab-${tab}`} className={`panel panel-${tab}`}>
        {panels[tab]}
      </section>
    </div>
  );
}

function Notices({ view, onDismiss, onRetry }: { view: PartyView; onDismiss?: (id: number) => void; onRetry?: () => void }) {
  const banner =
    view.status === "stale"
      ? "Out of sync with the party. Reconnecting…"
      : view.status === "error"
        ? `Disconnected: ${view.error ?? "unknown error"}`
        : undefined;
  return (
    <div role="status" className="notices">
      {banner && (
        <p className="notice notice-error">
          <span>{banner}</span>
          {view.status === "error" && onRetry && (
            <button type="button" className="secondary" onClick={onRetry}>
              Try again
            </button>
          )}
        </p>
      )}
      {view.notices.map((n) => (
        <p key={n.id} className={`notice notice-${n.level}`}>
          <span>{n.text}</span>
          {onDismiss && (
            <button type="button" className="link" aria-label="Dismiss" onClick={() => onDismiss(n.id)}>
              ×
            </button>
          )}
        </p>
      ))}
    </div>
  );
}
