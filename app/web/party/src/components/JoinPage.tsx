import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { PartyMode } from "@buildparty/protocol";
import { useNavigate, useParams } from "react-router";
import type { InviteInfo, PartyApi } from "../net/api";
import { inviteLink } from "../net/api";
import { loadSeat, saveSeat } from "../lib/seat";
import { inviteErrorKind } from "../lib/errors";
import { lastName, rememberName } from "../lib/firstRun";
import { ErrorPage } from "./ErrorPage";
import { JoinByCode } from "./lobby/JoinByCode";
import { rollName } from "./lobby/nameDice";
import "./lobby/lobby.css";

/** UI-2: /join with no token: type the room code a friend read out. */
export function JoinCodePage({ api }: { api: PartyApi }) {
  return (
    <div className="page narrow">
      <h1>Join a party</h1>
      <p className="lead">Type the 4-letter room code your host sees on their screen, or open the invite link they sent you.</p>
      <JoinByCode api={api} />
    </div>
  );
}

/** /join/:token: a friend picks a name and lands in the party. */
export function JoinPage({ api }: { api: PartyApi }) {
  const { token = "" } = useParams();
  const navigate = useNavigate();
  const [info, setInfo] = useState<InviteInfo>();
  const [error, setError] = useState<unknown>();
  useEffect(() => {
    let live = true;
    api.resolveInvite(token).then(
      (i) => {
        if (!live) return;
        // Tapping the invite again (or the host opening their own link) must
        // not trade a seat for a new one: go straight back in.
        const seat = loadSeat(i.partyId);
        if (seat?.memberToken || seat?.hostToken) navigate(`/party/${encodeURIComponent(i.partyId)}`, { replace: true });
        else setInfo(i);
      },
      (e: unknown) => live && setError(e),
    );
    return () => {
      live = false;
    };
  }, [api, token, navigate]);

  // T-43: a friendly page with one next step instead of a raw error.
  if (error !== undefined) return <ErrorPage kind={inviteErrorKind(error)} detail={error instanceof Error ? error.message : String(error)} />;
  if (info?.full) return <ErrorPage kind="party-full" />;
  const title = info?.hostName ? `Join ${info.hostName}'s party` : "Join the party";
  return (
    <div className="page narrow">
      <h1>{title}</h1>
      <p className="lead">Build a game together. You get your own AI buddy who turns your ideas into pitches.</p>
      <NameForm
        busy={!info}
        initial={lastName() ?? ""}
        submitLabel="Join"
        onSubmit={(name) => {
          if (!info) return;
          rememberName(name);
          saveSeat(info.partyId, { ...loadSeat(info.partyId), name, inviteToken: token, inviteUrl: inviteLink({ inviteToken: token }) });
          navigate(`/party/${encodeURIComponent(info.partyId)}`);
        }}
      />
    </div>
  );
}

const MODES: { mode: PartyMode; label: string; hint: string }[] = [
  { mode: "everyone", label: "Everyone pitches", hint: "all pitch, the Director merges, the group votes" },
  { mode: "leader", label: "One leader", hint: "you lead; friends add ideas and worries" },
  { mode: "inspire", label: "Inspire us", hint: "the Director offers pitches to pick from" },
];

/** How the group decides; the host can change it in the lobby too. */
export function ModePicker({ mode, onChange }: { mode: PartyMode; onChange: (m: PartyMode) => void }) {
  const id = useId();
  return (
    <fieldset className="modes" aria-labelledby={id}>
      <legend id={id}>How do you want to decide?</legend>
      {MODES.map((m) => (
        <label key={m.mode} className="mode">
          <input type="radio" name={`${id}-mode`} value={m.mode} checked={mode === m.mode} onChange={() => onChange(m.mode)} />
          <span>
            <strong>{m.label}</strong> <small>{m.hint}</small>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

export function NameForm({
  busy,
  submitLabel,
  onSubmit,
  extra,
  initial = "",
  autoFocus = true,
}: {
  busy: boolean;
  submitLabel: string;
  onSubmit: (name: string) => void | Promise<void>;
  extra?: ReactNode;
  /** T-43: a prefilled name (the last one used, or a suggestion). */
  initial?: string;
  autoFocus?: boolean;
}) {
  const id = useId();
  const [name, setName] = useState(initial);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (autoFocus) input.current?.focus();
  }, [autoFocus]);
  const clean = name.trim();
  return (
    <form
      className="name-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (clean && !busy) void onSubmit(clean.slice(0, 40));
      }}
    >
      <label htmlFor={id}>Your name</label>
      <div className="row name-row">
        <input
          id={id}
          ref={input}
          value={name}
          maxLength={40}
          autoComplete="nickname"
          enterKeyHint="go"
          onChange={(e) => setName(e.target.value)}
        />
        {/* UI-2: Kahoot-style name generator. */}
        <button type="button" className="secondary dice" data-testid="name-dice" aria-label="Pick a fun name" title="Pick a fun name" onClick={() => setName(rollName(name))}>
          <span aria-hidden="true">🎲</span>
        </button>
      </div>
      {extra}
      <button type="submit" disabled={!clean || busy}>
        {submitLabel}
      </button>
    </form>
  );
}
