import { render } from "@testing-library/react";
import { vi } from "vitest";
import type { BoardState, ClientMessage } from "@buildparty/protocol";
import { PartyScreen } from "../../party/src/components/PartyScreen";
import { initialView, type PartyView } from "../../party/src/lib/partyState";
import { hostOnly, seedDemo } from "../../mock/demo";

export function demoBoard(): BoardState {
  return seedDemo(hostOnly());
}

export function viewFor(board: BoardState, me: string, extra: Partial<PartyView> = {}): PartyView {
  return { ...initialView(), status: "connected", me, board, seq: 1, ...extra };
}

export function renderParty(opts: { board?: BoardState; me?: string; layout?: "phone" | "tablet" | "desktop"; view?: Partial<PartyView> } = {}) {
  const board = opts.board ?? demoBoard();
  const send = vi.fn<(msg: ClientMessage) => void>();
  const utils = render(
    <PartyScreen
      view={viewFor(board, opts.me ?? "m1", opts.view)}
      send={send}
      layout={opts.layout ?? "desktop"}
      inviteUrl="http://localhost/join/tok1"
    />,
  );
  return { ...utils, send, board };
}
