import type { RoomCodeControl } from "./ShareSheet";
import { useEffect, useRef, useState } from "react";
import type { ClientMessage } from "@buildparty/protocol";
import type { PartyView } from "../lib/partyState";
import { BoardPanel } from "./BoardPanel";
import { ChatPanel } from "./ChatPanel";
import { NowPanel, PhaseBanner } from "./NowPanel";
import { PartyPanel } from "./PartyPanel";
import type { WorldsApi } from "../net/worlds";
import type { PartyLevelApi } from "../net/safety";
import type { CalloutsApi } from "../net/callouts";
import type { LibraryApi } from "../assets-browser/api";
import { AssetBrowser } from "../assets-browser/AssetBrowser";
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
import { isRobloxSession } from "../lib/roblox";
import { Tour } from "./Tour";
import type { BudgetApi } from "../lib/budget";
import { PartyShell, type ShellTab } from "../shell/PartyShell";
import type { Layout } from "../shell/useLayout";
import { Seat } from "./ui";
import { seatIndexOf } from "../lib/partyState";
import { PlayProvider } from "./play/PlayContext";
import { PlayView } from "./play/PlayView";
import { canRewind, currentVersion } from "./play/savePoints";

export type { Layout };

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
  /** UI-2: the party's room code (shown on the invite card). */
  roomCode?: string;
  /** UI-2: the host's off/on switch for the room code. */
  roomCodeControl?: RoomCodeControl;
  /** UI-8: the free asset library (pick a character, then change it); omitted in unit tests. */
  library?: LibraryApi;
}

/** The lobby: Board, buddy chat and party panel; pure over the view. */
export function PartyScreen({ view, send, layout, inviteUrl, onDismissNotice, onRetry, worlds, callouts, remix, level, budget, admin, roomCode, roomCodeControl, library }: PartyScreenProps) {
  // UI-1: a phone opens on the buddy while the group is still at the start, on the Stage after.
  // Picked once, when the Board first arrives, so a phase change never moves a friend mid-sentence.
  const [picked, setTab] = useState<ShellTab>();
  const firstPhase = view.board?.party.phase;
  if (picked === undefined && firstPhase) setTab(firstPhase === "lobby" || firstPhase === "ideate" ? "buddy" : "stage");
  const tab: ShellTab = picked ?? "buddy";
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
  const onChat = layout === "desktop" ? focusChat : () => setTab("buddy");
  const early = board.party.phase === "lobby" || board.party.phase === "ideate";
  // UI-9: while a Board vote is open the sticky "Talk to <buddy>" would sit over the cards being picked.
  const voting = board.vote?.status === "open";
  const host = board.members.find((m) => m.id === board.party.hostId);
  const statusOf = (buddy: string) => board.status.find((s) => s.agent === buddy)?.text;
  const seats = (compact: boolean) =>
    board.members.map((m) => (
      <Seat
        key={m.id}
        name={m.name}
        index={seatIndexOf(board, m.id) ?? 0}
        status={statusOf(m.buddy.name) ?? `with ${m.buddy.name}`}
        host={m.id === board.party.hostId}
        you={m.id === me}
        online={m.connected}
        compact={compact}
      />
    ));

  const sheet =
    draft && callouts ? (
      <CalloutSheet
        callout={draft}
        api={callouts}
        onClose={() => setDraft(undefined)}
        // The buddy asks to confirm in chat: show it on a phone.
        onSent={() => setTab("buddy")}
      />
    ) : null;

  // UI-5: Undo on a world toast rewinds to the latest save point (T-16 rollback), after a confirm.
  const undoTo = canRewind(board, me, view.session) ? currentVersion(view.session?.versions) : undefined;

  // UI-5: PlayProvider holds what the Stage plays (the world or a playtest version) and the rewind confirm.
  return (
    <PlayProvider board={board} me={me} session={view.session} game={view.game} send={send} onChat={onChat}>
      {(play) => (
    <PartyShell
      layout={layout}
      playing={!!play.playing}
      onExitPlay={play.exit}
      title={host ? `${host.name}'s party` : "Your party"}
      phase={board.party.phase}
      tab={tab}
      onTab={setTab}
      overlays={
        <>
          {sheet}
          <WorldToast reload={view.reload} board={board} playing={!!play.playing} onUndo={undoTo ? () => play.askRewind(undoTo, "undo") : undefined} />
        </>
      }
      notices={<Notices view={view} onDismiss={onDismissNotice} onRetry={onRetry} />}
      // UI-2: in the lobby the seat circles on the invite card are the member list; the rail list returns once ideating.
      seats={board.party.phase === "lobby" ? null : seats(false)}
      compactSeats={seats(true)}
      party={
        <PartyPanel
          board={board}
          me={me}
          send={send}
          inviteUrl={inviteUrl}
          game={view.game}
          noLiveWorld={isRobloxSession(view.session)}
          worlds={worlds}
          level={level}
          budget={budget}
          admin={admin}
          onChat={onChat}
          roomCode={roomCode}
          roomCodeControl={roomCodeControl}
        />
      }
      pinned={
        // UI-5: while playing, the game is the Stage (the phase banner waits in the party view).
        play.playing ? undefined : (
        <>
          <PhaseBanner board={board} me={me} session={view.session} send={send} />
          {remixLine}
          {tour}
        </>
        )
      }
      stage={
        play.playing ? (
          <PlayView board={board} me={me} session={view.session} game={view.game} target={play.playing} />
        ) : (
        <>
          <CatchUpCard board={board} me={me} send={send} onChat={() => setTab("buddy")} />
          <NowPanel board={board} me={me} session={view.session} send={send} usage={budget} />
          <ConflictsPanel board={board} me={me} conflicts={view.session?.conflicts} send={send} />
          <CalloutsPanel board={board} callouts={view.session?.callouts} />
          <BoardPanel board={board} me={me} send={send} onChat={onChat} session={view.session} />
          {library && (
            <AssetBrowser
              api={library}
              onShowCard={(cardId) => setTimeout(() => document.querySelector(`[data-card-id="${CSS.escape(cardId)}"]`)?.scrollIntoView?.({ block: "center" }), 50)}
            />
          )}
        </>
        )
      }
      buddyTitle={`Chat with ${buddyName}`}
      buddy={
        <ChatPanel
          buddyName={buddyName}
          chat={view.chat}
          typing={view.buddyTyping}
          send={send}
          greet={early}
          seatIndex={seatIndexOf(board, me)}
          onOpenBoard={(cardId) => {
            // UI-2: "Posted to Board": the Stage on a phone, then the card itself.
            if (layout !== "desktop") setTab("stage");
            setTimeout(() => document.querySelector(`[data-card-id="${CSS.escape(cardId)}"]`)?.scrollIntoView?.({ block: "center" }), 50);
          }}
        />
      }
      primaryAction={early && !voting ? { label: `Talk to ${buddyName}`, onClick: () => setTab("buddy") } : undefined}
    />
      )}
    </PlayProvider>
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
