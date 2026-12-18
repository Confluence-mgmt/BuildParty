import { useEffect, useId, useState } from "react";
import { Link, useNavigate } from "react-router";
import type { PartyMode } from "@buildparty/protocol";
import type { PartyApi } from "../net/api";
import { inviteLink } from "../net/api";
import type { GalleryApi, GameCard } from "../net/gallery";
import { saveSeat } from "../lib/seat";
import { lastName, rememberName, suggestName } from "../lib/firstRun";
import { isBusy } from "../lib/errors";
import { ModePicker, NameForm } from "./JoinPage";
import { JoinByCode } from "./lobby/JoinByCode";
import { ErrorPage } from "./ErrorPage";

const MODE_NAME: Record<PartyMode, string> = { everyone: "Everyone pitches", leader: "One leader", inspire: "Inspire us" };

export const TAGLINE = "Make games with your friends and your AI buddies";

/** Shown when the gallery has fewer than 3 public games (a new server) or can't be reached. */
export const STARTER_EXAMPLES: Pick<GameCard, "slug" | "title" | "pitch" | "genre">[] = [
  { slug: "", title: "Glow Caves", pitch: "Light up a cave together; the dark creeps back if you split up.", genre: "Co-op platformer" },
  { slug: "", title: "Robot Swarm", pitch: "Hold off waves of robots with friends, one upgrade each per round.", genre: "Arena" },
  { slug: "", title: "Crate Doors", pitch: "Push crates onto plates to open doors, but only together.", genre: "Puzzle" },
];

/** The landing page (T-43): one line, "Start a party" in 2 taps, "Browse games", 3 examples. */
export function HomePage({ api, gallery }: { api: PartyApi; gallery?: Pick<GalleryApi, "list"> }) {
  const navigate = useNavigate();
  const formId = useId();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<PartyMode>("everyone");
  // Prefilled, so the second tap opens the lobby with no typing.
  const [suggested] = useState(() => lastName() ?? suggestName());

  if (error !== undefined && isBusy(error))
    return (
      <ErrorPage
        kind="server-busy"
        onRetry={() => {
          setError(undefined);
          setBusy(false);
        }}
      />
    );

  return (
    <div className="page landing">
      <section className="hero" aria-labelledby={`${formId}-h`}>
        <p className="brand">BuildParty</p>
        <h1 id={`${formId}-h`}>{TAGLINE}</h1>
        <p className="lead">Pitch ideas, vote, and watch your buddies build it while you play. 2 to 6 friends, no game dev needed.</p>
        {!open ? (
          <div className="hero-actions">
            <button type="button" className="big" onClick={() => setOpen(true)}>
              Start a party
            </button>
            <Link className="button secondary" to="/gallery">
              Browse games
            </Link>
          </div>
        ) : (
          <div id={formId} className="start-sheet" role="region" aria-label="Start a party">
            <NameForm
              busy={busy}
              initial={suggested}
              autoFocus={false}
              submitLabel="Open my lobby"
              extra={
                <details className="mode-more">
                  <summary>How will you decide? {MODE_NAME[mode]} (change)</summary>
                  <ModePicker mode={mode} onChange={setMode} />
                </details>
              }
              onSubmit={async (name) => {
                setBusy(true);
                setError(undefined);
                try {
                  const p = await api.createParty(name, mode);
                  rememberName(name);
                  saveSeat(p.partyId, { name, hostToken: p.hostToken, inviteUrl: inviteLink(p) });
                  navigate(`/party/${encodeURIComponent(p.partyId)}`);
                } catch (e) {
                  setError(e);
                  setBusy(false);
                }
              }}
            />
            {error !== undefined && (
              <p role="alert" className="notice notice-error">
                Could not start a party: {error instanceof Error ? error.message : String(error)}
              </p>
            )}
            <p className="hint">
              Or look around <Link to="/gallery">the gallery</Link> first.
            </p>
          </div>
        )}
        {/* UI-2: friends who were told a room code join from here. */}
        <JoinByCode api={api} compact />
      </section>
      <Steps />
      <Examples gallery={gallery} />
      <p className="home-links">
        <Link to="/me/games">My games</Link> · <Link to="/account">Save my stuff or sign in</Link>
      </p>
    </div>
  );
}

function Steps() {
  const id = useId();
  return (
    <section className="steps" aria-labelledby={id}>
      <h2 id={id}>How it works</h2>
      <ol>
        <li>
          <strong>Ideate</strong> Everyone tells their buddy an idea; the best ones get merged and voted on.
        </li>
        <li>
          <strong>Realize</strong> Pick the look and the plan together in a few quick votes.
        </li>
        <li>
          <strong>Implement</strong> Agents build it in lanes while you play and call out changes.
        </li>
      </ol>
    </section>
  );
}

function Examples({ gallery }: { gallery?: Pick<GalleryApi, "list"> }) {
  const id = useId();
  const [games, setGames] = useState<GameCard[]>();
  useEffect(() => {
    if (!gallery) return;
    let live = true;
    gallery.list({ sort: "plays", level: "everyone" }).then(
      (d) => live && setGames(d.games.slice(0, 3)),
      () => live && setGames([]),
    );
    return () => {
      live = false;
    };
  }, [gallery]);
  const real = games ?? [];
  const shown = [...real, ...STARTER_EXAMPLES.slice(0, Math.max(0, 3 - real.length))];
  return (
    <section className="examples" aria-labelledby={id}>
      <h2 id={id}>Made with BuildParty</h2>
      <ul className="example-list">
        {shown.map((g, i) => (
          <li key={g.slug || `starter-${i}`} className="example">
            {g.slug ? (
              <Link to={`/gallery/${encodeURIComponent(g.slug)}`} className="example-link">
                <strong>{g.title}</strong>
              </Link>
            ) : (
              <strong>{g.title}</strong>
            )}
            {g.genre && <span className="tag">{g.genre}</span>}
            <p>{g.pitch}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
