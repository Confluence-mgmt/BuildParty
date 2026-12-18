import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { ClientMessage } from "@buildparty/protocol";
import type { PartyView } from "../lib/partyState";
import { BoardPanel } from "./BoardPanel";
import { ChatPanel } from "./ChatPanel";
import { NowPanel, PhaseBanner } from "./NowPanel";
import { PartyPanel } from "./PartyPanel";
import type { WorldsApi } from "../net/worlds";
import type { PartyLevelApi } from "../net/safety";
import type { CalloutsApi } from "../net/callouts";
import { calloutIsOurs, listenForCallouts, type GameCallout } from "../lib/callout";
import { withoutTicket } from "../lib/world";
import { CalloutSheet } from "./CalloutSheet";
import { CalloutsPanel } from "./CalloutsPanel";
import { ConflictsPanel } from "./ConflictsPanel";
import { RemixBanner } from "./RemixPage";
import type { RemixApi } from "../net/remix";
import { WorldToast } from "./WorldToast";
import { CatchUpCard } from "./CatchUpCard";
import { ErrorPage } from "./ErrorPage";
import { isPartyFull } from "../lib/errors";
import { Tour } from "./Tour";
import type { BudgetApi } from "../lib/budget";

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
  /** T-21: sends call-outs from the game; without it the sheet does not open. */
  callouts?: CalloutsApi;
  /** T-30: shows "Remixing <game>" while the party is in the lobby or ideate; omitted in tests and the mock. */
  remix?: RemixApi;
  /** T-31: the party's content level (host only). */
  level?: PartyLevelApi;
  /** T-48: the host's usage meter (T-32b's meter, worded as usage). */
  budget?: BudgetApi;
  /** T-48: an admin account also sees dollars. */
  admin?: boolean;
}

/** The lobby: Board, buddy chat and party panel; pure over the view. */
export function PartyScreen({ view, send, layout, inviteUrl, onDismissNotice, onRetry, worlds, callouts, remix, level, budget, admin }: PartyScreenProps) {
  const [tab, setTab] = useState<TabKey>("chat");
  const id = useId();
  // T-21: a call-out from the game (a "Play here" frame or a game tab of this site) opens the sheet.
  const [draft, setDraft] = useState<GameCallout>();
  // Only from this party's world: another party's game in another tab says its own world.
  const game = useRef(view.game);
  game.current = view.game;
  // T-26b: the last few worlds this party ran, so a restart's brief gap does not drop a call-out.
  const recent = useRef<NonNullable<typeof view.game>[]>([]);
  // Another party in the same screen (the route keeps the component): forget the old party's worlds.
  const recentParty = useRef(view.board?.party.id);
  if (view.board?.party.id && view.board.party.id !== recentParty.current) {
    recentParty.current = view.board.party.id;
    recent.current = [];
  }
  // T-24e: one world, whatever ticket its URL carries this minute (the newest entry keeps the newest URL).
  if (view.game?.url) {
    const url = withoutTicket(view.game.url);
    recent.current = [view.game, ...recent.current.filter((g) => withoutTicket(g.url) !== url)].slice(0, 3);
  }
  useEffect(
    () => (callouts ? listenForCallouts(setDraft, window, (c) => calloutIsOurs(c, [game.current, ...recent.current], window.location)) : undefined),
    [callouts],
  );
  const board = view.board;
  if (!board && view.status === "error" && isPartyFull(view.error)) return <ErrorPage kind="party-full" />;
  if (!board) {
    return (
      <div className="screen loading">
        <Notices view={view} onDismiss={onDismissNotice} onRetry={onRetry} />
        <p>{view.status === "error" ? "Could not reach the party." : "Joining the party…"}</p>
      </div>
    );
  }
  const me = view.me;
  const remixLine = remix && (board.party.phase === "lobby" || board.party.phase === "ideate") ? <RemixBanner partyId={board.party.id} api={remix} /> : null;
  const buddyName = board.members.find((m) => m.id === me)?.buddy.name ?? "your buddy";
  // T-43: the first-run tour, while the group is still at the start.
  const tour = board.party.phase === "lobby" || board.party.phase === "ideate" ? <Tour /> : null;
  const focusChat = () => (document.querySelector(".col-chat .composer input") as HTMLInputElement | null)?.focus();
  const panels: Record<TabKey, ReactNode> = {
    chat: <ChatPanel buddyName={buddyName} chat={view.chat} typing={view.buddyTyping} send={send} greet={board.party.phase === "lobby" || board.party.phase === "ideate"} />,
    board: (
      <>
        <CatchUpCard board={board} me={me} send={send} onChat={() => setTab("chat")} />
        <NowPanel board={board} me={me} session={view.session} send={send} usage={budget} />
        <ConflictsPanel board={board} me={me} conflicts={view.session?.conflicts} send={send} />
        <CalloutsPanel board={board} callouts={view.session?.callouts} />
        <BoardPanel board={board} me={me} send={send} onChat={layout === "phone" ? () => setTab("chat") : focusChat} />
      </>
    ),
    party: (
      <PartyPanel
        board={board}
        me={me}
        send={send}
        inviteUrl={inviteUrl}
        game={view.game}
        worlds={worlds}
        level={level}
        budget={budget}
        admin={admin}
        onChat={layout === "phone" ? () => setTab("chat") : focusChat}
      />
    ),
  };

  const sheet =
    draft && callouts ? (
      <CalloutSheet
        callout={draft}
        api={callouts}
        onClose={() => setDraft(undefined)}
        // The buddy asks to confirm in chat: show it on a phone.
        onSent={() => setTab("chat")}
      />
    ) : null;

  if (layout === "desktop") {
    return (
      <div className="screen desktop">
        {sheet}
        <Notices view={view} onDismiss={onDismissNotice} onRetry={onRetry} />
        <WorldToast reload={view.reload} />
        <PhaseBanner board={board} me={me} session={view.session} send={send} />
      {remixLine}
        <div className="columns">
          <aside aria-label="Party" className="col col-party">
            {panels.party}
          </aside>
          <main aria-label="Board" className="col col-board">
            {tour}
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
      {sheet}
      <Notices view={view} onDismiss={onDismissNotice} onRetry={onRetry} />
      <WorldToast reload={view.reload} />
      <PhaseBanner board={board} me={me} session={view.session} send={send} />
      {remixLine}
      {tour}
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

/** Notices shown at once in the sticky bar. */
const NOTICES_SHOWN = 2;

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
      {/* T-26: the bar is sticky, so only the newest two (a phone screen would otherwise be covered by live updates). */}
      {view.notices.slice(-NOTICES_SHOWN).map((n) => (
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
