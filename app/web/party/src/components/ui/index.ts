// UI-1: shared primitives for every screen. Styles: ./ui.css. Gallery: /dev/ui.
// Docs: docs/ui/design-system.md. UsageNote is T-48's (not here).
import "./ui.css";

export { BottomTabs, type BottomTab, type BottomTabsProps } from "./BottomTabs";
export { ChangesChip, type ChangesChipProps } from "./ChangesChip";
export { GameTile, type GameTileProps } from "./GameTile";
export { LaneCard, type LaneCardProps, type LaneStatus } from "./LaneCard";
export { PHASE_STEPS, PhaseBar, type PhaseBarProps } from "./PhaseBar";
export { PrimaryAction, type PrimaryActionProps } from "./PrimaryAction";
export { ReadyCheck, type ReadyCheckProps } from "./ReadyCheck";
export { RoomCode, type RoomCodeProps } from "./RoomCode";
export { SavePointTimeline, type SavePoint, type SavePointTimelineProps } from "./SavePointTimeline";
export { Seat, type SeatProps } from "./Seat";
export { Sheet, type SheetProps } from "./Sheet";
export { StickyCard, type StickyCardProps } from "./StickyCard";
export { Toast, type ToastProps } from "./Toast";
export { VoteSession, clock, type VoteSessionProps } from "./VoteSession";
export { initial, seatStyle } from "./seatStyle";
