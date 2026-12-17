import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { PartyMode } from "@buildparty/protocol";
import { useNavigate, useParams } from "react-router";
import type { InviteInfo, PartyApi } from "../net/api";
import { inviteLink } from "../net/api";
import { loadSeat, saveSeat } from "../lib/seat";

/** /join/:token: a friend picks a name and lands in the party. */
export function JoinPage({ api }: { api: PartyApi }) {
  const { token = "" } = useParams();
  const navigate = useNavigate();
  const [info, setInfo] = useState<InviteInfo>();
  const [error, setError] = useState<string>();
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
      (e: unknown) => live && setError(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      live = false;
    };
  }, [api, token, navigate]);

  const title = info?.hostName ? `Join ${info.hostName}'s party` : "Join the party";
  return (
    <div className="page narrow">
      <h1>{title}</h1>
      <p className="lead">Build a game together. You get your own AI buddy who turns your ideas into pitches.</p>
      {error ? (
        <p role="alert" className="notice notice-error">
          This invite does not work: {error}. Ask your host for a new link.
        </p>
      ) : (
        <NameForm
          busy={!info}
          submitLabel="Join"
          onSubmit={(name) => {
            if (!info) return;
            saveSeat(info.partyId, { ...loadSeat(info.partyId), name, inviteToken: token, inviteUrl: inviteLink({ inviteToken: token }) });
            navigate(`/party/${encodeURIComponent(info.partyId)}`);
          }}
        />
      )}
    </div>
  );
}

/** /: the host names themselves and starts a party. */
export function HomePage({ api }: { api: PartyApi }) {
  const navigate = useNavigate();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<PartyMode>("everyone");
  return (
    <div className="page narrow">
      <h1>BuildParty</h1>
      <p className="lead">Start a party, send the link to 1 to 5 friends, and build a game together with your AI buddies.</p>
      <NameForm
        busy={busy}
        submitLabel="Start a party"
        extra={<ModePicker mode={mode} onChange={setMode} />}
        onSubmit={async (name) => {
          setBusy(true);
          setError(undefined);
          try {
            const p = await api.createParty(name, mode);
            saveSeat(p.partyId, { name, hostToken: p.hostToken, inviteUrl: inviteLink(p) });
            navigate(`/party/${encodeURIComponent(p.partyId)}`);
          } catch (e) {
            setError(e instanceof Error ? e.message : String(e));
            setBusy(false);
          }
        }}
      />
      {error && (
        <p role="alert" className="notice notice-error">
          Could not start a party: {error}
        </p>
      )}
      <p className="home-links">
        <a href="/gallery">Browse games</a> · <a href="/me/games">My games</a> · <a href="/account">Save my stuff or sign in</a>
      </p>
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
}: {
  busy: boolean;
  submitLabel: string;
  onSubmit: (name: string) => void | Promise<void>;
  extra?: ReactNode;
}) {
  const id = useId();
  const [name, setName] = useState("");
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.focus();
  }, []);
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
      <input
        id={id}
        ref={input}
        value={name}
        maxLength={40}
        autoComplete="nickname"
        enterKeyHint="go"
        onChange={(e) => setName(e.target.value)}
      />
      {extra}
      <button type="submit" disabled={!clean || busy}>
        {submitLabel}
      </button>
    </form>
  );
}
