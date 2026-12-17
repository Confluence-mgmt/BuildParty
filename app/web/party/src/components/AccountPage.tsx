import { useCallback, useEffect, useId, useState } from "react";
import { Link, useNavigate } from "react-router";
import type { Account, AccountApi, MyGame } from "../net/account";
import { localSeats } from "../lib/seats";
import { loadSeat, saveSeat } from "../lib/seat";
import { SignupConsent } from "../../../legal/LegalPages";

function message(e: unknown): string {
  const text = e instanceof Error ? e.message : String(e);
  // The browser's own wording when the person closes the passkey sheet.
  if (/NotAllowedError|timed out or was not allowed/i.test(text)) return "The passkey step was cancelled.";
  return text;
}

function useAccount(api: AccountApi) {
  const [state, setState] = useState<{ account: Account | null; providers: { id: string; label: string }[] } | undefined>();
  const [error, setError] = useState<string>();
  const reload = useCallback(() => {
    api.me().then(setState, (e: unknown) => setError(message(e)));
  }, [api]);
  useEffect(reload, [reload]);
  return { state, setState, error, setError, reload };
}

/** /account: keep playing as a guest, or "Save my stuff" with one passkey. Sign in, add a device, sign out. */
export function AccountPage({ api }: { api: AccountApi }) {
  const navigate = useNavigate();
  const { state, setState, error, setError } = useAccount(api);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string>();
  const local = localSeats();
  const [name, setName] = useState(local.names[0] ?? "");
  const nameId = useId();

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(undefined);
    setNote(undefined);
    try {
      await fn();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };

  if (!state) return <div className="page narrow">{error ? <p role="alert" className="notice notice-error">{error}</p> : <p>Loading…</p>}</div>;
  const { account, providers } = state;

  return (
    <div className="page narrow account">
      <h1>{account ? "Your account" : "Save my stuff"}</h1>
      {error && (
        <p role="alert" className="notice notice-error">
          {error}
        </p>
      )}
      {note && (
        <p role="status" className="notice">
          {note}
        </p>
      )}
      {account ? (
        <>
          <div className="who">
            <img src={account.avatarUrl} alt="" width={56} height={56} className="avatar" />
            <div>
              <strong className="who-name">{account.displayName}</strong>
              <div className="hint">
                {account.passkeys} passkey{account.passkeys === 1 ? "" : "s"}
                {account.linked.length > 0 && ` · linked: ${account.linked.join(", ")}`}
              </div>
              <div className="hint">Account id: {account.id}</div>
            </div>
          </div>
          <div className="actions">
            <Link className="button" to="/me/games">
              My games
            </Link>
            <Link className="button secondary" to="/account/devices">
              My devices
            </Link>
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  const a = await api.addDevice();
                  setState({ ...state, account: a });
                  setNote("Added. You can sign in on that device with its passkey now.");
                })
              }
            >
              Add a device
            </button>
            {local.seats.length > 0 && (
              <button
                type="button"
                className="secondary"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    const r = await api.claim(local.seats);
                    setNote(`Saved ${r.linked.length + r.already.length} of ${local.seats.length} parties on this browser to your account.`);
                  })
                }
              >
                Save this browser's parties
              </button>
            )}
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  await api.signOut();
                  setState({ ...state, account: null });
                })
              }
            >
              Sign out
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="lead">
            You can keep playing as a guest. Save your stuff with a passkey (your fingerprint, face or phone lock, no password) and your parties, cards and games
            follow you to any device.
          </p>
          <form
            className="name-form"
            onSubmit={(e) => {
              e.preventDefault();
              const clean = name.trim().slice(0, 40);
              if (!clean || busy) return;
              void run(async () => {
                const r = await api.createAccount(clean, local.seats);
                setState({ ...state, account: r.account });
                navigate("/me/games");
              });
            }}
          >
            <label htmlFor={nameId}>Your name</label>
            <input id={nameId} value={name} maxLength={40} autoComplete="nickname" onChange={(e) => setName(e.target.value)} />
            <button type="submit" disabled={busy || !name.trim()}>
              Save my stuff
            </button>
            <SignupConsent />
            {local.seats.length > 0 && (
              <p className="hint">
                Brings along {local.seats.length} part{local.seats.length === 1 ? "y" : "ies"} from this browser.
              </p>
            )}
          </form>
          <div className="actions">
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  const a = await api.signIn();
                  setState({ ...state, account: a });
                  navigate("/me/games");
                })
              }
            >
              I have an account: sign in with a passkey
            </button>
            {providers
              .filter((p) => p.id !== "passkey")
              .map((p) => (
                <a key={p.id} className="button secondary" href={api.providerUrl(p.id)}>
                  Continue with {p.label}
                </a>
              ))}
          </div>
        </>
      )}
    </div>
  );
}

function ago(ms: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  return d === 1 ? "yesterday" : `${d} days ago`;
}

/** /me/games: games I host or joined, last played first, with Continue. */
export function MyGamesPage({ api }: { api: AccountApi }) {
  const navigate = useNavigate();
  const [games, setGames] = useState<MyGame[]>();
  const [error, setError] = useState<string>();
  const [signedOut, setSignedOut] = useState(false);
  const [busy, setBusy] = useState<string>();

  useEffect(() => {
    let live = true;
    (async () => {
      const me = await api.me();
      if (!me.account) {
        if (live) setSignedOut(true);
        return;
      }
      // No quiet claim here: on a shared computer that would take someone else's guest seats.
      // Saving this browser's parties is an explicit button on the account page.
      const g = await api.games();
      if (live) setGames(g);
    })().catch((e: unknown) => live && setError(message(e)));
    return () => {
      live = false;
    };
  }, [api]);

  if (signedOut)
    return (
      <div className="page narrow">
        <h1>My games</h1>
        <p className="lead">Sign in or save your stuff to see your games on any device.</p>
        <Link className="button" to="/account">
          Save my stuff or sign in
        </Link>
      </div>
    );

  return (
    <div className="page narrow my-games">
      <h1>My games</h1>
      {error && (
        <p role="alert" className="notice notice-error">
          {error}
        </p>
      )}
      {!games && !error && <p>Loading…</p>}
      {games?.length === 0 && (
        <div className="empty-state">
          <p className="empty-icon" aria-hidden="true">
            🕹️
          </p>
          <p className="lead">No games yet. Games you build with friends show up here, ready to continue on any device.</p>
          <Link className="button" to="/">
            Start a party
          </Link>
          <p className="hint">Got an invite? Open the link your friend sent you.</p>
        </div>
      )}
      <p className="home-links">
        <Link to="/gallery">Browse games friends made</Link>
      </p>
      <ul className="game-list">
        {games?.map((g) => (
          <li key={g.partyId} className="card game-row" aria-label={g.title}>
            <div>
              <strong>{g.title}</strong>
              <div className="hint">
                {g.role === "host" ? "You host" : `Joined as ${g.memberName}`} · {g.members} {g.members === 1 ? "person" : "people"} · {g.phase} · last played{" "}
                <time dateTime={new Date(g.lastPlayedAt).toISOString()}>{ago(g.lastPlayedAt)}</time>
              </div>
            </div>
            <div className="row">
              {g.playUrl && (
                <a className="button secondary" href={g.playUrl}>
                  Play
                </a>
              )}
              {g.role === "host" && g.gameSlug && (
                <Link className="button secondary" to={`/me/publish?game=${encodeURIComponent(g.gameSlug)}`}>
                  Publish
                </Link>
              )}
              <button
                type="button"
                disabled={busy === g.partyId}
                onClick={async () => {
                  setBusy(g.partyId);
                  // This browser is already seated there: go straight in (a new token would push out another device's).
                  const here = loadSeat(g.partyId);
                  if (here?.memberToken && here.memberId === g.memberId) return navigate(`/party/${encodeURIComponent(g.partyId)}`);
                  try {
                    const c = await api.continueGame(g.partyId);
                    const { reconnectionToken: _old, ...kept } = loadSeat(g.partyId) ?? { name: g.memberName };
                    saveSeat(g.partyId, { ...kept, name: g.memberName, memberToken: c.memberToken, memberId: c.memberId });
                    navigate(`/party/${encodeURIComponent(g.partyId)}`);
                  } catch (e) {
                    setError(message(e));
                    setBusy(undefined);
                  }
                }}
              >
                Continue
              </button>
            </div>
          </li>
        ))}
      </ul>
      <p>
        <Link to="/account">Account</Link> · <Link to="/">Start a new party</Link>
      </p>
    </div>
  );
}
