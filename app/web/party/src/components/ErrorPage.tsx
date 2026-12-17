import { useEffect } from "react";
import { Link, useParams } from "react-router";
import { ERROR_KINDS, type ErrorKind } from "../lib/errors";

interface Copy {
  icon: string;
  title: string;
  text: string;
  /** The one next step. */
  action: { label: string; to: string } | { label: string; reload: true };
}

const COPY: Record<ErrorKind, Copy> = {
  "not-found": {
    icon: "🧭",
    title: "This page wandered off",
    text: "The link may be old or mistyped. Nothing is lost: your parties are still where you left them.",
    action: { label: "Go to the start", to: "/" },
  },
  "invite-expired": {
    icon: "⌛",
    title: "This invite has expired",
    text: "Invite links stop working after a while, or when the host makes a new one. Ask whoever sent it for a fresh link.",
    action: { label: "Start your own party", to: "/" },
  },
  "party-full": {
    icon: "🎟️",
    title: "This party is full",
    text: "A party holds 6 people, and this one has them all. You can start your own and bring your own friends.",
    action: { label: "Start your own party", to: "/" },
  },
  "game-hidden": {
    icon: "🙈",
    title: "This game is hidden",
    text: "It may be private, still being checked, or the link is missing its key. Plenty of other games are open to play.",
    action: { label: "Browse games", to: "/gallery" },
  },
  "server-busy": {
    icon: "🛠️",
    title: "We're a bit busy",
    text: "Lots of parties are building right now. Give it a few seconds and try again; nothing you made is lost.",
    action: { label: "Try again", reload: true },
  },
};

/** T-43: a friendly error page with one next step. `onRetry` replaces a reload for "server busy". */
export function ErrorPage({ kind, detail, onRetry }: { kind: ErrorKind; detail?: string; onRetry?: () => void }) {
  const c = COPY[kind];
  useEffect(() => {
    const before = document.title;
    document.title = `${c.title} · BuildParty`;
    return () => {
      document.title = before;
    };
  }, [c.title]);
  return (
    <div className="page narrow error-page" data-error={kind}>
      <p className="error-icon" aria-hidden="true">
        {c.icon}
      </p>
      <h1>{c.title}</h1>
      <p className="lead">{c.text}</p>
      {detail && <p className="hint">Details: {detail}</p>}
      {"to" in c.action ? (
        <Link className="button" to={c.action.to}>
          {c.action.label}
        </Link>
      ) : (
        <button type="button" onClick={() => (onRetry ? onRetry() : window.location.reload())}>
          {c.action.label}
        </button>
      )}
    </div>
  );
}

/** /oops/:kind, so every error page has an address (links from the server and the tests). */
export function ErrorRoute() {
  const { kind = "" } = useParams();
  return <ErrorPage kind={(ERROR_KINDS as string[]).includes(kind) ? (kind as ErrorKind) : "not-found"} />;
}
