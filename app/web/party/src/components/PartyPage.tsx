import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { useParams } from "react-router";
import { PROTOCOL_VERSION, type ClientMessage } from "@buildparty/protocol";
import type { Connect, PartyLink } from "../net/connection";
import { initialView, reducePartyView } from "../lib/partyState";
import { loadSeat, saveSeat, type Seat } from "../lib/seat";
import { PartyScreen } from "./PartyScreen";
import { useLayout, type Layout } from "../shell/useLayout";
import { httpWorldsApi } from "../net/worlds";
import { httpPartyLevelApi } from "../net/safety";
import { httpCalloutsApi } from "../net/callouts";
import { httpLibraryApi } from "../assets-browser/api";
import { httpWorldTicket } from "../net/tickets";
import { serveWorldTickets, useWorldBackHint } from "../lib/worldTickets";
import { httpRemixApi } from "../net/remix";
import { httpBudgetApi } from "../lib/budget";
import { httpAccountApi } from "../net/account";
import { fetchRoomCode, turnRoomCodeOff } from "../net/api";

const remixApi = httpRemixApi();

const TYPING_TIMEOUT_MS = 20_000;

/** /party/:id: connects with this tab's seat and renders the lobby. */
export function PartyPage({ connect }: { connect: Connect }) {
  const { id = "" } = useParams();
  const [seat] = useState<Seat | undefined>(() => loadSeat(id));
  const layout = useLayout();
  if (!seat?.memberToken && !seat?.hostToken && !seat?.inviteToken) {
    return (
      <div className="page narrow">
        <h1>Join the party</h1>
        <p className="lead">Open the invite link your host sent you to join this party.</p>
      </div>
    );
  }
  return <Connected partyId={id} seat={seat} connect={connect} layout={layout} />;
}

function Connected({ partyId, seat, connect, layout }: { partyId: string; seat: Seat; connect: Connect; layout: Layout }) {
  const [view, dispatch] = useReducer(reducePartyView, undefined, initialView);
  const link = useRef<PartyLink>(undefined);
  const typingTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // Bumped to connect again: after a seq gap (a join always starts with a full state) or on "Try again".
  const [generation, setGeneration] = useState(0);
  const stale = view.status === "stale";
  useEffect(() => {
    if (stale) setGeneration((g) => g + 1);
  }, [stale]);

  useEffect(() => {
    let cancelled = false;
    const live = <A extends unknown[]>(fn: (...a: A) => void) => (...a: A) => {
      if (!cancelled) fn(...a);
    };
    // Start on the next task: React StrictMode mounts, unmounts and mounts
    // again at once, and two invite joins would seat the friend twice.
    const start = setTimeout(() => {
      connect(
        { partyId, ...seat, ...loadSeat(partyId) },
        {
          onWelcome: (w) => {
            // Saved even if this connection was cancelled: the server seated us,
            // and the next join must reclaim that seat, not take a new one.
            saveSeat(partyId, { ...loadSeat(partyId), name: seat.name, memberToken: w.memberToken, memberId: w.memberId });
            if (!cancelled) dispatch({ type: "connected", me: w.memberId });
          },
          onMessage: live((msg) => dispatch({ type: "server", msg })),
          onLeave: live((reason) => dispatch({ type: "disconnected", reason })),
        },
      ).then(
        (l) => {
          if (cancelled) return l.leave();
          link.current = l;
          const latest = loadSeat(partyId);
          saveSeat(partyId, { ...latest, name: seat.name, reconnectionToken: l.reconnectionToken });
          // A reconnect keeps the session and may send no welcome: we are still the member we were.
          if (latest?.memberId) dispatch({ type: "connected", me: latest.memberId });
          // UI-6: the landing prompt's pitch is the host's first message to their buddy (once).
          const pitch = latest?.pitch?.trim();
          if (pitch) {
            const { pitch: _sent, ...rest } = loadSeat(partyId) ?? latest!;
            saveSeat(partyId, rest);
            l.send({ v: PROTOCOL_VERSION, type: "chat-to-buddy", text: pitch.slice(0, 4000) });
            dispatch({ type: "chat-sent", text: pitch });
            clearTimeout(typingTimer.current);
            typingTimer.current = setTimeout(() => dispatch({ type: "typing-timeout" }), TYPING_TIMEOUT_MS);
          }
        },
        live((e: unknown) => dispatch({ type: "disconnected", reason: e instanceof Error ? e.message : String(e) })),
      );
    }, 0);
    return () => {
      cancelled = true;
      clearTimeout(start);
      if (link.current) {
        // A consented leave ends the session: the next connect joins with the member token.
        const { reconnectionToken: _gone, ...rest } = loadSeat(partyId) ?? { name: seat.name };
        saveSeat(partyId, rest);
      }
      link.current?.leave();
      link.current = undefined;
      clearTimeout(typingTimer.current);
    };
    // The seat is read once per party; a reconnection token update must not reconnect.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [partyId, connect, generation]);

  const send = useCallback((msg: ClientMessage) => {
    link.current?.send(msg);
    if (msg.type === "chat-to-buddy") {
      dispatch({ type: "chat-sent", text: msg.text });
      clearTimeout(typingTimer.current);
      typingTimer.current = setTimeout(() => dispatch({ type: "typing-timeout" }), TYPING_TIMEOUT_MS);
    }
  }, []);

  // "Continue a world" (T-24): needs this tab's host or member token (the latter arrives with the welcome).
  const worldsToken = seat.hostToken ?? loadSeat(partyId)?.memberToken;
  const worlds = useMemo(() => (worldsToken ? httpWorldsApi(partyId, worldsToken) : undefined), [partyId, worldsToken]);
  // T-24e: the game world asks this page for a fresh world ticket before every join and retry.
  const me = useRef(view.me);
  me.current = view.me;
  useEffect(
    () => (worldsToken ? serveWorldTickets({ partyId, memberId: () => me.current, fetchTicket: httpWorldTicket(partyId, worldsToken) }) : undefined),
    [partyId, worldsToken],
  );
  // T-20d: when the world comes back (crash restart, rolled-back reload), its game reconnects now.
  useWorldBackHint(partyId, view.game);
  // T-21: call-outs post with the same token.
  const callouts = useMemo(() => (worldsToken ? httpCalloutsApi(partyId, worldsToken) : undefined), [partyId, worldsToken]);
  // UI-8: the asset browser reads the free library with the same token.
  const library = useMemo(() => (worldsToken ? httpLibraryApi(partyId, worldsToken) : undefined), [partyId, worldsToken]);
  // T-31: the host picks the party's content level (host token).
  const level = useMemo(() => (seat.hostToken ? httpPartyLevelApi(partyId, seat.hostToken) : undefined), [partyId, seat.hostToken]);

  // T-32b: the host's budget meter (host token).
  const budget = useMemo(() => (seat.hostToken ? httpBudgetApi(partyId, seat.hostToken) : undefined), [partyId, seat.hostToken]);
  // T-48: only an admin account sees the meter in dollars.
  const [admin, setAdmin] = useState(false);
  useEffect(() => {
    if (!seat.hostToken) return;
    let live = true;
    httpAccountApi()
      .me()
      .then((r) => live && setAdmin(!!r.account?.isAdmin))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [seat.hostToken]);

  // UI-2: the room code for the invite card. The host's page makes it and renews it every minute
  // (a code lives only while someone uses the party); a friend's page reads it. A dead code disappears.
  // The host can turn it off; refreshes keep it off until the host turns it on again.
  const [roomCode, setRoomCode] = useState<{ code?: string; off: boolean }>({ off: false });
  const [codeTick, setCodeTick] = useState(0);
  // Bumped by the host's switch: a refresh that started before it must not undo what the switch showed.
  const codeGen = useRef(0);
  const joined = view.status === "connected";
  useEffect(() => {
    if (!worldsToken || !joined) return;
    let live = true;
    const refresh = () => {
      const gen = codeGen.current;
      return fetchRoomCode(partyId, worldsToken)
        .then((c) => live && gen === codeGen.current && setRoomCode(c))
        .catch(() => live && gen === codeGen.current && setRoomCode((r) => ({ off: r.off })));
    };
    void refresh();
    const timer = setInterval(() => void refresh(), 60_000);
    const onVisible = () => document.visibilityState === "visible" && void refresh();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      live = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [partyId, worldsToken, joined, codeTick]);
  const hostToken = seat.hostToken;
  const roomCodeControl = useMemo(
    () =>
      hostToken
        ? {
            off: roomCode.off,
            setOn: (on: boolean) => {
              codeGen.current += 1;
              const done = on
                ? fetchRoomCode(partyId, hostToken, undefined, true).then(setRoomCode)
                : turnRoomCodeOff(partyId, hostToken).then(() => setRoomCode({ off: true }));
              void done.catch(() => setCodeTick((t) => t + 1));
            },
          }
        : undefined,
    [hostToken, partyId, roomCode.off],
  );

  return (
    <PartyScreen
      view={view}
      roomCode={roomCode.code}
      roomCodeControl={roomCodeControl}
      send={send}
      layout={layout}
      inviteUrl={seat.inviteUrl}
      worlds={worlds}
      callouts={callouts}
      library={library}
      remix={remixApi}
      level={level}
      budget={budget}
      admin={admin}
      onDismissNotice={(id) => dispatch({ type: "dismiss-notice", id })}
      onRetry={() => setGeneration((g) => g + 1)}
    />
  );
}
