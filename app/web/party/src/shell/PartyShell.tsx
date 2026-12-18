import { useId, type ReactNode } from "react";
import type { Phase } from "@buildparty/protocol";
import { BottomTabs, PhaseBar, PrimaryAction, Sheet } from "../components/ui";
import type { Layout } from "./useLayout";
import "./shell.css";

export type ShellTab = "buddy" | "stage" | "party";

const TABS: { key: ShellTab; label: string }[] = [
  { key: "buddy", label: "Buddy" },
  { key: "stage", label: "Stage" },
  { key: "party", label: "Party" },
];

export interface PartyShellProps {
  layout: Layout;
  /** "Mike's party". */
  title: string;
  phase: Phase;
  /** Seats, full size (desktop rail, phone Party tab, tablet party drawer). */
  seats: ReactNode;
  /** Seats as avatars only (tablet 64 px rail). */
  compactSeats: ReactNode;
  /** The party panel (invite, world, host controls) under the seats. */
  party: ReactNode;
  /** The current phase's main view. */
  stage: ReactNode;
  /** What is happening now (phase banner, remix line, tour): top of the stage; on a phone above every tab. */
  pinned?: ReactNode;
  /** Your buddy chat. */
  buddy: ReactNode;
  /** "Chat with Pip". */
  buddyTitle: string;
  /** Which part a phone shows; on a tablet "buddy" and "party" open their drawers. Desktop shows all three. */
  tab: ShellTab;
  onTab: (tab: ShellTab) => void;
  /** The phase's one primary action: a sticky full-width 56 px pill on a phone's Stage. */
  primaryAction?: { label: string; onClick: () => void };
  /** Timer, needs-you count, host menu: right side of the top bar. */
  topExtras?: ReactNode;
  /** Sticky notices under the top bar. */
  notices?: ReactNode;
  /** Toasts and sheets that sit over everything. */
  overlays?: ReactNode;
  /** Play: the game is the hero. Phone and tablet go full-bleed with the buddy in a bottom sheet. */
  playing?: boolean;
  onExitPlay?: () => void;
}

/**
 * UI-1: the Party Room layout (hybrid UI spec section 3). Pure layout: the
 * screens inside it are passed in, so UI-2 to UI-6 restyle them one by one.
 */
export function PartyShell(p: PartyShellProps) {
  const id = useId();
  const panelId = `${id}-panel`;
  const top = (
    <header className="shell-top" data-testid="shell-top">
      <span className="shell-logo display" aria-hidden="true">
        BP
      </span>
      <span className="shell-title">
        <span className="shell-brand">BuildParty</span>
        <strong className="shell-party display">{p.title}</strong>
      </span>
      {p.layout === "phone" ? (
        <PhaseBar phase={p.phase} variant="stepper" />
      ) : (
        <PhaseBar phase={p.phase} />
      )}
      <span className="shell-extras">
        {p.topExtras}
        {p.layout === "tablet" && (
          <>
            <button type="button" className="secondary" data-testid="open-party" onClick={() => p.onTab("party")}>
              Party
            </button>
            <button type="button" className="secondary" data-testid="open-buddy" onClick={() => p.onTab("buddy")}>
              Buddy
            </button>
          </>
        )}
      </span>
    </header>
  );

  if (p.playing && p.layout !== "desktop") {
    return (
      <div className="shell shell-play" data-testid="party-shell">
        {p.overlays}
        {p.notices}
        <main aria-label="Stage" className="shell-stage">
          {p.stage}
        </main>
        <div className="play-hud">
          <button type="button" className="secondary" onClick={p.onExitPlay}>
            Back to party
          </button>
          <button type="button" data-testid="open-buddy" onClick={() => p.onTab("buddy")}>
            Buddy
          </button>
        </div>
        <Sheet open={p.tab === "buddy"} title={p.buddyTitle} onClose={() => p.onTab("stage")}>
          {p.buddy}
        </Sheet>
      </div>
    );
  }

  if (p.layout === "desktop") {
    return (
      <div className={`shell shell-desktop screen desktop${p.playing ? " playing" : ""}`} data-testid="party-shell">
        {p.overlays}
        {top}
        {p.notices}
        <div className="shell-body">
          {!p.playing && (
            <aside aria-label="Party" className="shell-rail col col-party">
              <div className="seat-list">{p.seats}</div>
              {p.party}
            </aside>
          )}
          <main aria-label="Stage" className="shell-stage col col-board">
            {p.playing && p.onExitPlay && (
              <button type="button" className="secondary back-pill" onClick={p.onExitPlay}>
                Back to party
              </button>
            )}
            {p.pinned}
            {p.stage}
          </main>
          <aside aria-label="Buddy chat" className="shell-dock col col-chat">
            <h2 className="col-title">{p.buddyTitle}</h2>
            {p.buddy}
          </aside>
        </div>
      </div>
    );
  }

  if (p.layout === "tablet") {
    return (
      <div className="shell shell-tablet" data-testid="party-shell">
        {p.overlays}
        {top}
        {p.notices}
        <div className="shell-body">
          <aside aria-label="Party" className="shell-rail compact">
            <div className="seat-list">{p.compactSeats}</div>
          </aside>
          <main aria-label="Stage" className="shell-stage col col-board">
            {p.pinned}
            {p.stage}
          </main>
        </div>
        <Sheet open={p.tab === "party"} side="left" title="Party" onClose={() => p.onTab("stage")}>
          <div className="seat-list">{p.seats}</div>
          {p.party}
        </Sheet>
        <Sheet open={p.tab === "buddy"} side="right" title={p.buddyTitle} onClose={() => p.onTab("stage")}>
          <div className="col-chat sheet-chat">{p.buddy}</div>
        </Sheet>
      </div>
    );
  }

  const panelClass = { buddy: "panel-chat", stage: "panel-board", party: "panel-party" }[p.tab];
  return (
    <div className="shell shell-phone screen phone" data-testid="party-shell">
      {p.overlays}
      {top}
      {p.notices}
      {p.pinned}
      <section id={panelId} role="tabpanel" aria-labelledby={`${panelId}-tab-${p.tab}`} className={`shell-panel panel ${panelClass}`}>
        {p.tab === "buddy" && p.buddy}
        {p.tab === "stage" && p.stage}
        {p.tab === "party" && (
          <>
            <div className="seat-list">{p.seats}</div>
            {p.party}
          </>
        )}
      </section>
      {p.tab === "stage" && p.primaryAction && (
        <div className="shell-primary">
          <PrimaryAction sticky onClick={p.primaryAction.onClick}>
            {p.primaryAction.label}
          </PrimaryAction>
        </div>
      )}
      <BottomTabs label="Party views" tabs={TABS} value={p.tab} onChange={p.onTab} panelId={panelId} />
    </div>
  );
}
