import { useEffect, useId, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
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
import { GameTile } from "./ui";
import { HeroClip } from "./home/HeroClip";
import { KIT_CHIPS, kitThumb } from "./home/kits";
import { toTile } from "./home/tiles";
import "./home/home.css";

const MODE_NAME: Record<PartyMode, string> = { everyone: "Everyone pitches", leader: "One leader", inspire: "Inspire us" };

export const TAGLINE = "Make games with your friends and your AI buddies";
/** UI-6: the hero prompt (spec 4.1). */
export const PROMPT = "What should we make tonight?";
/** The longest pitch the prompt keeps (the buddy chat takes 4000; a pitch is a line or two). */
export const PITCH_MAX = 280;

/** Shown when the gallery has fewer than 3 public games (a new server) or can't be reached. */
export const STARTER_EXAMPLES: Pick<GameCard, "slug" | "title" | "pitch" | "genre" | "kit">[] = [
  { slug: "", title: "Glow Caves", pitch: "Light up a cave together; the dark creeps back if you split up.", genre: "Co-op platformer", kit: "platformer" },
  { slug: "", title: "Robot Swarm", pitch: "Hold off waves of robots with friends, one upgrade each per round.", genre: "Arena", kit: "arena" },
  { slug: "", title: "Crate Doors", pitch: "Push crates onto plates to open doors, but only together.", genre: "Puzzle", kit: "puzzle" },
];

/**
 * The landing page (T-43, restyled by UI-6, spec 4.1): a hero with a looping
 * clip, "What should we make tonight?" (the pitch goes into the new party's
 * first buddy message), 6 kit chips, a "Played by friends" strip and the
 * Ideate, Realize, Implement picture strip. Still 2 taps to a lobby.
 */
export function HomePage({ api, gallery }: { api: PartyApi; gallery?: Pick<GalleryApi, "list"> }) {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const formId = useId();
  const promptId = useId();
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<PartyMode>("everyone");
  // A starter tile links here with ?pitch=: it fills the prompt.
  const [pitch, setPitch] = useState(() => (params.get("pitch") ?? "").slice(0, PITCH_MAX));
  const [kit, setKit] = useState<string>();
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

  const trimmed = pitch.trim();
  return (
    <div className="landing landing-v2">
      <section className="landing-hero" aria-labelledby={`${formId}-h`}>
        <HeroClip />
        <div className="landing-hero-inner">
          <p className="brand">BuildParty</p>
          <h1 id={`${formId}-h`}>{TAGLINE}</h1>
          <p className="lead">Pitch ideas, vote, and watch your buddies build it while you play. 2 to 6 friends, no game dev needed.</p>
          <form
            className="pitch-box"
            data-testid="pitch-box"
            onSubmit={(e) => {
              e.preventDefault();
              setOpen(true);
            }}
          >
            <label htmlFor={promptId} className="pitch-label">
              {PROMPT}
            </label>
            <textarea
              id={promptId}
              ref={promptRef}
              rows={2}
              maxLength={PITCH_MAX}
              value={pitch}
              placeholder="A co-op game where we..."
              onChange={(e) => {
                setPitch(e.target.value);
                setKit(undefined);
              }}
            />
            <div className="pitch-actions">
              <button type="submit" className="big" data-testid="start-party">
                Start a party
              </button>
              <Link className="button secondary" to="/gallery">
                Browse games
              </Link>
            </div>
          </form>
          <div className="kit-chips" role="group" aria-label="Start from a kit" data-testid="kit-chips">
            {KIT_CHIPS.map((k) => (
              <button
                key={k.id}
                type="button"
                className="kit-chip"
                aria-pressed={kit === k.id}
                data-testid={`kit-${k.id}`}
                onClick={() => {
                  setKit(k.id);
                  setPitch(k.pitch);
                  promptRef.current?.focus();
                }}
              >
                <img src={k.thumb} alt="" width={64} height={36} loading="lazy" />
                <span>{k.label}</span>
              </button>
            ))}
          </div>
          {open && (
            <div id={formId} className="start-sheet" role="region" aria-label="Start a party">
              {trimmed && (
                <p className="start-pitch" data-testid="start-pitch">
                  Your buddy hears first: <q>{trimmed}</q>
                </p>
              )}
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
                    saveSeat(p.partyId, { name, hostToken: p.hostToken, inviteUrl: inviteLink(p), ...(trimmed ? { pitch: trimmed } : {}) });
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
            </div>
          )}
          {/* UI-2: friends who were told a room code join from here. */}
          <div className="join-slot" data-testid="join-slot">
            <JoinByCode api={api} compact />
          </div>
        </div>
      </section>
      <div className="landing-body">
        <PlayedByFriends gallery={gallery} />
        <Steps />
        <p className="home-links">
          <Link to="/me/games">My games</Link> · <Link to="/account">Save my stuff or sign in</Link>
        </p>
      </div>
    </div>
  );
}

const STEPS = [
  { name: "Ideate", img: "/landing/step-ideate.svg", text: "Everyone tells their buddy an idea. The best ones get merged and voted on." },
  { name: "Realize", img: "/landing/step-realize.svg", text: "Pick the look and the plan together in a few quick votes." },
  { name: "Implement", img: "/landing/step-implement.jpg", text: "Buddies build it in lanes while you play and call out changes." },
];

/** UI-6: the three steps as pictures (replaces T-43's text list). */
function Steps() {
  const id = useId();
  return (
    <section className="step-strip" aria-labelledby={id} data-testid="steps">
      <h2 id={id}>Ideate, realize, implement</h2>
      <ol>
        {STEPS.map((s, i) => (
          <li key={s.name}>
            <img src={s.img} alt="" loading="lazy" width={480} height={270} />
            <strong>
              {i + 1}. {s.name}
            </strong>
            <span>{s.text}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** UI-6: games your friends played first (signed in), then the most played; topped up with starter pitches on a new server. */
function PlayedByFriends({ gallery }: { gallery?: Pick<GalleryApi, "list"> }) {
  const id = useId();
  const [games, setGames] = useState<GameCard[]>();
  useEffect(() => {
    if (!gallery) return;
    let live = true;
    gallery.list({ sort: "plays", level: "everyone" }).then(
      (d) => live && setGames([...d.games].sort((a, b) => (b.friendsPlayed ?? 0) - (a.friendsPlayed ?? 0) || b.plays - a.plays).slice(0, 6)),
      () => live && setGames([]),
    );
    return () => {
      live = false;
    };
  }, [gallery]);
  const real = games ?? [];
  const starters = STARTER_EXAMPLES.slice(0, Math.max(0, 3 - real.length));
  return (
    <section className="shelf played-strip" aria-labelledby={id} data-testid="played-strip">
      <div className="shelf-head">
        <h2 id={id}>Played by friends</h2>
        <Link to="/gallery">See all</Link>
      </div>
      <ul className="shelf-row" aria-label="Played by friends">
        {real.map((g) => (
          <li key={g.slug}>
            <GameTile {...toTile(g)} />
          </li>
        ))}
        {starters.map((g) => (
          <li key={`starter-${g.title}`} data-testid="starter-tile">
            <GameTile title={g.title} href={`/?pitch=${encodeURIComponent(g.pitch)}`} cover={kitThumb(g.kit)} />
            <p className="starter-pitch">{g.pitch}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
