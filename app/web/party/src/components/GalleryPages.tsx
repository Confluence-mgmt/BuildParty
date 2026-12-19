import { useEffect, useId, useMemo, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import {
  PublishBlocked,
  setViewerLevel,
  viewerLevel,
  type AssetCredits,
  type ContentLevel,
  type GalleryApi,
  type GameCard,
  type GamePage as Page,
  type MyPublishable,
  type PublishInput,
  type PublishIssue,
  type Recipe,
  type Sort,
  type Visibility,
} from "../net/gallery";
import { loadSeat } from "../lib/seat";
import { Markdown } from "../lib/markdown";
import { GameLicences } from "../../../legal/LegalPages";
import type { SafetyApi } from "../net/safety";
import { ErrorPage } from "./ErrorPage";
import { DesktopDownloads } from "./DesktopDownloads";
import { isBusy } from "../lib/errors";
import { GameTile, initial, seatStyle } from "./ui";
import { Shelf } from "./home/Shelf";
import { KIT_CHIPS, kitLabel } from "./home/kits";
import { shelves, toTile } from "./home/tiles";
import "./home/home.css";

/** T-43: what turning a level on means, in one line. */
const LEVEL_NOTE: Record<Exclude<ContentLevel, "everyone">, string> = {
  teen: "Teen games can have cartoon violence, mild scares or crude jokes.",
  mature: "Mature games can have realistic violence, horror or strong language.",
};
const rank = (l: ContentLevel) => LEVELS.findIndex((x) => x.level === l);
type LevelSetter = Pick<SafetyApi, "setViewerLevel">;

/** T-43 (T-31b follow-up): ask before showing teen or mature games; the server keeps the choice. */
function LevelGate({ level, api, onDone, onCancel }: { level: Exclude<ContentLevel, "everyone">; api?: LevelSetter; onDone: () => void; onCancel?: () => void }) {
  const id = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  return (
    <section className="notice level-gate" role="region" aria-labelledby={id}>
      <div>
        <h2 id={id}>Show {level} games?</h2>
        <p>{LEVEL_NOTE[level]} You can switch back any time.</p>
        {error && <p role="alert">{error}</p>}
        <div className="row">
          <button
            type="button"
            disabled={busy || !api}
            onClick={async () => {
              setBusy(true);
              setError(undefined);
              try {
                await api!.setViewerLevel(level, true);
                setViewerLevel(level);
                onDone();
              } catch (e) {
                setError(errText(e));
                setBusy(false);
              }
            }}
          >
            Yes, show {level} games
          </button>
          {onCancel && (
            <button type="button" className="secondary" onClick={onCancel}>
              Not now
            </button>
          )}
        </div>
      </div>
    </section>
  );
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const LEVELS: { level: ContentLevel; label: string }[] = [
  { level: "everyone", label: "Everyone" },
  { level: "teen", label: "Teen" },
  { level: "mature", label: "Mature" },
];
const SORT_LABELS: Record<Sort, string> = { new: "Newest", plays: "Most played", remixes: "Most remixed" };

function Cover({ url, title, big = false }: { url?: string; title: string; big?: boolean }) {
  if (url) return <img className={big ? "cover cover-big" : "cover"} src={url} alt="" loading="lazy" />;
  return (
    <div className={big ? "cover cover-big cover-empty" : "cover cover-empty"} aria-hidden="true">
      {title.slice(0, 1).toUpperCase()}
    </div>
  );
}

function Stats({ g }: { g: GameCard }) {
  return (
    <p className="game-stats" data-testid="game-stats">
      <span>{g.plays} play{g.plays === 1 ? "" : "s"}</span>
      <span>{g.remixes} remix{g.remixes === 1 ? "" : "es"}</span>
      {g.fun !== undefined && <span>fun {g.fun}/5</span>}
    </p>
  );
}

/** UI-6: a grid of GameTiles (search, filters, and "All games" under the shelves). */
function TileGrid({ games, label = "Games" }: { games: GameCard[]; label?: string }) {
  return (
    <ul className="tile-grid" aria-label={label} data-testid="game-grid">
      {games.map((g) => (
        <li key={g.slug}>
          <GameTile {...toTile(g)} />
        </li>
      ))}
    </ul>
  );
}

/**
 * /gallery (T-29, restyled by UI-6, spec 4.10): shelves (Friends played, New,
 * Multiplayer, Remix-friendly) over every listed game; search, kit chips, sort
 * and content level. The server only lists public, live, shown games up to
 * the viewer's level (T-31, T-31b).
 */
export function GalleryPage({ api, levels }: { api: GalleryApi; levels?: LevelSetter }) {
  const [params, setParams] = useSearchParams();
  const sort = (["new", "plays", "remixes"].includes(params.get("sort") ?? "") ? params.get("sort") : "new") as Sort;
  const genre = params.get("genre") ?? "";
  const kit = KIT_CHIPS.some((k) => k.id === params.get("kit")) ? params.get("kit")! : "";
  const q = params.get("q") ?? "";
  const [level, setLevel] = useState<ContentLevel>(() => viewerLevel());
  const [text, setText] = useState(q);
  const [data, setData] = useState<{ games: GameCard[]; total: number; genres: string[]; viewerLevel?: ContentLevel }>();
  const [error, setError] = useState<string>();
  const [reload, setReload] = useState(0);
  const searchId = useId();

  useEffect(() => {
    let live = true;
    setError(undefined);
    api.list({ sort, genre: genre || undefined, ...(kit ? { kit } : {}), level, q: q || undefined }).then(
      (d) => live && setData(d),
      (e: unknown) => live && setError(errText(e)),
    );
    return () => {
      live = false;
    };
  }, [api, sort, genre, kit, level, q, reload]);

  // T-43: the server caps the list at the viewer's own level; ask before going above it.
  const capped = data?.viewerLevel !== undefined && level !== "everyone" && rank(data.viewerLevel) < rank(level) ? level : undefined;
  const filtered = !!(q || genre || kit);
  // Shelves only for the plain view; a search, a filter or a sort shows one grid.
  const browsing = !filtered && sort === "new";

  const set = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next, { replace: true });
  };

  return (
    <div className="page gallery gallery-v2">
      <header className="gallery-head">
        <h1>Games friends made</h1>
        <p className="lead">Play them right here, and see exactly how each one was made.</p>
        <form
          role="search"
          className="gallery-search"
          onSubmit={(e) => {
            e.preventDefault();
            set("q", text.trim());
          }}
        >
          <label htmlFor={searchId} className="visually-hidden">
            Search games
          </label>
          <input id={searchId} type="search" placeholder="Search titles and pitches" value={text} onChange={(e) => setText(e.target.value)} />
          <button type="submit">Search</button>
        </form>
        <div className="kit-chips kit-chips-small" role="group" aria-label="Kit" data-testid="kit-filter">
          <button type="button" className="kit-chip" aria-pressed={!kit} onClick={() => set("kit", "")}>
            <span>All</span>
          </button>
          {KIT_CHIPS.map((k) => (
            <button key={k.id} type="button" className="kit-chip" aria-pressed={kit === k.id} data-testid={`kit-${k.id}`} onClick={() => set("kit", kit === k.id ? "" : k.id)}>
              <img src={k.thumb} alt="" width={48} height={27} loading="lazy" />
              <span>{k.label}</span>
            </button>
          ))}
        </div>
        <div className="gallery-filters">
          <label>
            Sort{" "}
            <select value={sort} onChange={(e) => set("sort", e.target.value === "new" ? "" : e.target.value)}>
              {(Object.keys(SORT_LABELS) as Sort[]).map((s) => (
                <option key={s} value={s}>
                  {SORT_LABELS[s]}
                </option>
              ))}
            </select>
          </label>
          <label>
            Content{" "}
            <select
              value={level}
              onChange={(e) => {
                const l = e.target.value as ContentLevel;
                setLevel(l);
                setViewerLevel(l);
              }}
            >
              {LEVELS.map((l) => (
                <option key={l.level} value={l.level}>
                  {l.label}
                </option>
              ))}
            </select>
          </label>
          {genre && (
            <button type="button" className="chip" aria-pressed="true" onClick={() => set("genre", "")}>
              {genre} ✕<span className="visually-hidden"> (clear the genre)</span>
            </button>
          )}
        </div>
      </header>
      {error && (
        <p role="alert" className="notice notice-error">
          {error}
        </p>
      )}
      {!data && !error && <p>Loading…</p>}
      {capped && (
        <LevelGate
          level={capped}
          api={levels}
          onDone={() => setReload((n) => n + 1)}
          onCancel={() => {
            setLevel("everyone");
            setViewerLevel("everyone");
          }}
        />
      )}
      {data && data.games.length === 0 && (
        <div className="empty-state">
          <p className="empty-icon" aria-hidden="true">
            {filtered ? "🔍" : "🎮"}
          </p>
          {filtered ? (
            <>
              <p className="lead">
                No games match {q ? `"${q}"` : "this filter"}
                {(genre || kit) && q ? ` in ${genre || kitLabel(kit)}` : genre || kit ? ` (${genre || kitLabel(kit)})` : ""}.
              </p>
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  setText("");
                  setParams(new URLSearchParams(sort === "new" ? {} : { sort }), { replace: true });
                }}
              >
                Clear filters
              </button>
            </>
          ) : (
            <>
              <p className="lead">No public games yet. Be the first: start a party and publish what you make.</p>
              <Link className="button" to="/">
                Start a party
              </Link>
            </>
          )}
        </div>
      )}
      {data && data.games.length > 0 && browsing && (
        <div className="shelves" data-testid="shelves">
          {shelves(data.games).map((s) => (
            <Shelf key={s.id} title={s.title} games={s.games.slice(0, 12)} testId={`shelf-${s.id}`} />
          ))}
          <section className="all-games" aria-labelledby={`${searchId}-all`}>
            <h2 id={`${searchId}-all`}>All games</h2>
            <TileGrid games={data.games} />
          </section>
        </div>
      )}
      {data && data.games.length > 0 && !browsing && <TileGrid games={data.games} />}
      <p className="home-links">
        <Link to="/">Start a party</Link> · <Link to="/me/games">My games</Link> · <Link to="/me/publish">Publish a game</Link>
      </p>
    </div>
  );
}

/** The makers as an avatar stack plus names (one colour each, in credit order). */
function Makers({ names, testId }: { names: string[]; testId?: string }) {
  if (!names.length) return <p className="makers">Friends on BuildParty</p>;
  return (
    <p className="makers" data-testid={testId}>
      <span className="avatar-stack" aria-hidden="true">
        {names.slice(0, 6).map((n, i) => (
          <span key={i} className="seat-avatar small" style={seatStyle(i)}>
            {initial(n)}
          </span>
        ))}
      </span>
      <span>{names.join(", ")}</span>
    </p>
  );
}

/** UI-6 Credits tab (spec 4.11): the makers, then the remix chain as chips, nearest original first, then asset credits. */
function Credits({ page }: { page: Page }) {
  return (
    <section className="section credits" aria-label="Credits" data-testid="credits">
      <h2>Made by</h2>
      <Makers names={page.makers} />
      {page.credits.length > 0 && (
        <>
          <h3>Remix chain</h3>
          <ol className="credit-chips" aria-label="Remix chain">
            {page.credits.map((c, i) => (
              <li key={`${c.gameId}-${i}`} className={c.status === "removed" ? "removed" : undefined}>
                {/* Every link reads "Remix of ..." to a screen reader; on screen only the first says it, the arrows say the rest. */}
                <span className={i === 0 ? undefined : "visually-hidden"}>Remix of </span>
                {c.status === "removed" ? (
                  <em>original removed</em>
                ) : c.url ? (
                  <Link to={c.url}>{c.title}</Link>
                ) : (
                  <strong>{c.title}</strong>
                )}
                {c.authors.length > 0 && c.status !== "removed" && <> by {c.authors.join(", ")}</>}
              </li>
            ))}
          </ol>
        </>
      )}
      <AssetCreditsList credits={page.assetCredits} />
    </section>
  );
}

/** T-52b: the asset credits from the game's manifest. CC-BY lines are required, so they come first and in full. */
export function AssetCreditsList({ credits }: { credits?: AssetCredits }) {
  if (!credits || (!credits.required.length && !credits.thanks.length && !credits.sources.length)) return null;
  return (
    <div className="asset-credits">
      <h3>Assets</h3>
      {credits.required.length > 0 && (
        <ul aria-label="Asset credits">
          {credits.required.map((c) => (
            <li key={c.id}>{c.line}</li>
          ))}
        </ul>
      )}
      {credits.thanks.length > 0 && (
        <details>
          <summary>Thanks to the free assets in this game ({credits.thanks.length})</summary>
          <ul aria-label="Asset thanks">
            {credits.thanks.map((c) => (
              <li key={c.id}>{c.line}</li>
            ))}
          </ul>
        </details>
      )}
      {credits.sources.map((s) => (
        <p key={s} className="muted">
          {s}
        </p>
      ))}
    </div>
  );
}

function RecipeView({ recipe }: { recipe: Recipe }) {
  return (
    <div className="recipe">
      {recipe.gameSoul && (
        <section className="section" aria-label="GameSoul">
          <h2>The idea (GameSoul)</h2>
          <Markdown text={recipe.gameSoul} headingOffset={2} />
        </section>
      )}
      {recipe.styleBible && (
        <section className="section" aria-label="Style bible">
          <h2>Style bible</h2>
          <Markdown text={recipe.styleBible} headingOffset={2} />
        </section>
      )}
      {recipe.styleFrames.length > 0 && (
        <section className="section" aria-label="Style frames">
          <h2>Style frames</h2>
          <div className="frames">
            {recipe.styleFrames.map((f) => (
              <img key={f.name} src={f.url} alt={`Style frame ${f.name}`} loading="lazy" />
            ))}
          </div>
        </section>
      )}
      {recipe.lanes.length > 0 && (
        <section className="section" aria-label="Plan">
          <h2>The plan{recipe.planRevision ? ` (revision ${recipe.planRevision})` : ""}</h2>
          <ul className="lanes-recipe">
            {recipe.lanes.map((l, i) => (
              <li key={i} className="card">
                <h3>{l.name}</h3>
                <p className="hint">
                  {l.owner} directed this{l.focus ? `: ${l.focus}` : ""}
                </p>
                <ul className="md-list">
                  {l.tasks.map((t, j) => (
                    <li key={j}>{t.title}</li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        </section>
      )}
      {(recipe.versions.length > 0 || recipe.playtests.length > 0) && (
        <section className="section" aria-label="History">
          <h2>History</h2>
          <ul className="md-list">
            {recipe.versions.map((v) => (
              <li key={v.version}>
                <strong>{v.version}</strong> {v.date.slice(0, 10)}: {v.message}
              </li>
            ))}
            {recipe.playtests.map((p) => (
              <li key={`pt${p.version}`}>
                Playtest of version {p.version}: {p.answers} answer{p.answers === 1 ? "" : "s"}
                {p.fun !== undefined ? `, fun ${p.fun}/5` : ""}
              </li>
            ))}
          </ul>
          {recipe.planHistory.length > 0 && (
            <details>
              <summary>Earlier plans ({recipe.planHistory.length})</summary>
              {recipe.planHistory.map((h) => (
                <pre key={h.name} className="recipe-pre">
                  {h.text}
                </pre>
              ))}
            </details>
          )}
        </section>
      )}
      {recipe.assets.length > 0 && (
        <section className="section" aria-label="Assets">
          <h2>Assets</h2>
          <ul className="asset-list">
            {recipe.assets.map((a) => (
              <li key={a.file}>
                <code>{a.file}</code>
                <span className="hint">
                  {[a.kind, a.provider && `${a.provider}${a.model ? ` (${a.model})` : ""}`, a.license].filter(Boolean).join(" · ")}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {recipe.prompts.length > 0 && (
        <section className="section" aria-label="Key prompts">
          <h2>Key prompts</h2>
          {recipe.prompts.map((p, i) => (
            <details key={i}>
              <summary>{p.name}</summary>
              <pre className="recipe-pre">{p.text}</pre>
            </details>
          ))}
        </section>
      )}
    </div>
  );
}

/** T-31's report reasons (server/safety REPORT_REASONS): the id is sent, the label is shown. */
const REPORT_REASONS: [string, string][] = [
  ["copyright", "Copies someone else's game or brand"],
  ["wrong_level", "Wrong content level"],
  ["hate", "Hate"],
  ["harassment", "Bullying or harassment"],
  ["real_person", "Targets a real person"],
  ["sexual", "Sexual content"],
  ["minors", "Harm to children"],
  ["extremism", "Extremist content"],
  ["other", "Something else"],
];

function ReportForm({ api, slug, onDone }: { api: GalleryApi; slug: string; onDone: (note: string) => void }) {
  const [reason, setReason] = useState(REPORT_REASONS[0]![0]);
  const [text, setText] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="feedback-form report-form"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(undefined);
        try {
          await api.report(slug, reason, text.trim());
          onDone("Thanks, we'll take a look.");
        } catch (err) {
          setError(errText(err));
          setBusy(false);
        }
      }}
    >
      <label>
        What's wrong?{" "}
        <select value={reason} onChange={(e) => setReason(e.target.value)}>
          {REPORT_REASONS.map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label>
        Anything to add? <textarea value={text} maxLength={500} onChange={(e) => setText(e.target.value)} rows={3} />
      </label>
      {error && (
        <p role="alert" className="notice notice-error">
          {error}
        </p>
      )}
      <button type="submit" disabled={busy}>
        Send report
      </button>
    </form>
  );
}

type GameTab = "about" | "recipe" | "credits";

/** /gallery/:slug: Play in place, credits, versions, Remix, Download, Report, and the Recipe tab. */
export function GamePage({ api, levels }: { api: GalleryApi; levels?: LevelSetter }) {
  const { slug = "" } = useParams();
  const [params] = useSearchParams();
  const k = params.get("k") ?? undefined;
  const seat = useMemo(() => {
    const partyId = params.get("party");
    const s = partyId ? loadSeat(partyId) : undefined;
    const token = s?.memberToken ?? s?.hostToken;
    return partyId && token ? { partyId, token } : undefined;
  }, [params]);
  const [page, setPage] = useState<Page>();
  const [error, setError] = useState<string>();
  const [tab, setTab] = useState<GameTab>(() => (["recipe", "credits"].includes(params.get("tab") ?? "") ? (params.get("tab") as GameTab) : "about"));
  const [recipe, setRecipe] = useState<Recipe>();
  const [playing, setPlaying] = useState<string>();
  const [reporting, setReporting] = useState(false);
  const [note, setNote] = useState<string>();
  // T-43: friendly pages for a hidden game, a busy server, or a level gate.
  const [failure, setFailure] = useState<"hidden" | "busy">();
  const [gated, setGated] = useState<Exclude<ContentLevel, "everyone">>();
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    setFailure(undefined);
    setGated(undefined);
    api.game(slug, { k, seat }).then(
      (p) => {
        if (!live) return;
        setPage(p);
        document.title = `${p.title} on BuildParty`;
      },
      (e: unknown) => {
        if (!live) return;
        const err = e as { status?: number; gate?: string; contentLevel?: ContentLevel };
        if (err.status === 404) return setFailure("hidden");
        if (err.status === 403 && err.gate === "level" && err.contentLevel && err.contentLevel !== "everyone") return setGated(err.contentLevel);
        if (isBusy(e)) return setFailure("busy");
        setError(errText(e));
      },
    );
    return () => {
      live = false;
    };
  }, [api, slug, k, seat, attempt]);

  useEffect(() => {
    if (tab !== "recipe" || recipe) return;
    api.recipe(slug, { k, seat }).then(setRecipe, (e: unknown) => setError(errText(e)));
  }, [api, tab, recipe, slug, k, seat]);

  if (failure === "hidden" && !page) return <ErrorPage kind="game-hidden" />;
  if (failure === "busy" && !page) return <ErrorPage kind="server-busy" onRetry={() => setAttempt((n) => n + 1)} />;
  if (gated && !page)
    return (
      <div className="page narrow">
        <p className="crumbs">
          <Link to="/gallery">← Gallery</Link>
        </p>
        <LevelGate level={gated} api={levels} onDone={() => setAttempt((n) => n + 1)} />
      </div>
    );
  if (error && !page)
    return (
      <div className="page narrow">
        <p role="alert" className="notice notice-error">
          {error}
        </p>
        <Link to="/gallery">Back to the gallery</Link>
      </div>
    );
  if (!page) return <div className="page narrow">Loading…</div>;

  const play = (url: string) => {
    setPlaying(url);
    api.play(slug, { k, seat }).catch(() => undefined);
  };
  const tabs: { id: GameTab; label: string }[] = [
    { id: "about", label: "About" },
    { id: "recipe", label: "Recipe" },
    { id: "credits", label: "Credits" },
  ];

  return (
    <div className="page game-page game-page-v2">
      <p className="crumbs">
        <Link to="/gallery">← Gallery</Link>
      </p>
      {page.canEdit && (
        <div className="notice owner-bar" role="status">
          <span>
            {page.unpublished ? "Unpublished: only you can see this." : page.hidden ? "Hidden while it is reviewed." : `Visible to: ${page.visibility === "public" ? "everyone (listed)" : page.visibility === "link" ? "anyone with the link" : "your party"}`}
            {page.shareUrl && page.visibility === "link" && (
              <>
                {" "}
                · Share link: <code className="share">{new URL(page.shareUrl, window.location.origin).href}</code>
              </>
            )}
          </span>
          <Link className="button secondary" to={`/me/publish?game=${encodeURIComponent(page.slug)}`}>
            Edit
          </Link>
        </div>
      )}
      <div className="game-hero">
        {playing ? (
          <div className="player">
            <iframe
              title={`${page.title} (playing)`}
              src={playing}
              sandbox="allow-scripts allow-pointer-lock allow-popups"
              allow="fullscreen; gamepad; autoplay"
              allowFullScreen
            />
            <button type="button" className="secondary" onClick={() => setPlaying(undefined)}>
              Stop
            </button>
          </div>
        ) : (
          <div className="hero-cover">
            <Cover url={page.coverUrl} title={page.title} big />
            <button type="button" className="play-big" data-testid="play" onClick={() => play(page.playUrl)}>
              ▶ Play
            </button>
          </div>
        )}
        <div className="hero-text">
          <h1>{page.title}</h1>
          <p className="lead">{page.pitch}</p>
          <Makers names={page.makers} testId="hero-makers" />
          <p className="game-proof">
            {page.loved !== undefined && <span className="proof-loved">{page.loved}% loved</span>}
            <span className="tag" data-testid="engine-tag">{page.engine === "roblox" ? "Roblox" : "Godot"}</span>
            {page.kit && <span className="tag">{kitLabel(page.kit) ?? page.kit}</span>}
            {page.genre && <span className="tag">{page.genre}</span>}
            {page.tags.map((t) => (
              <span key={t} className="badge">
                {t}
              </span>
            ))}
          </p>
          <Stats g={page} />
          <div className="row actions-row">
            {page.remixUrl && (
              <a className="button big remix-cta" href={page.remixUrl} data-testid="remix-with-friends">
                Remix with friends
              </a>
            )}
            {page.downloadUrl && (
              <a className="button secondary" href={page.downloadUrl} download>
                {page.engine === "roblox" ? "Download project and .rbxl" : "Download project"}
              </a>
            )}
            {page.canReport && (
              <button type="button" className="secondary" onClick={() => setReporting((r) => !r)}>
                Report
              </button>
            )}
          </div>
          {page.desktopDownloads && <DesktopDownloads links={page.desktopDownloads} />}
          {note && (
            <p role="status" className="notice">
              {note}
            </p>
          )}
          {reporting && (
            <ReportForm
              api={api}
              slug={slug}
              onDone={(n) => {
                setReporting(false);
                setNote(n);
              }}
            />
          )}
        </div>
      </div>

      <div className="tabs game-tabs" role="tablist" aria-label="About this game">
        {tabs.map((t) => (
          <button key={t.id} type="button" role="tab" id={`game-tab-${t.id}`} aria-selected={tab === t.id} aria-controls={`game-panel-${t.id}`} data-testid={`tab-${t.id}`} onClick={() => setTab(t.id)}>
            {t.label}
          </button>
        ))}
      </div>
      {tab === "about" && (
        <div role="tabpanel" id="game-panel-about" aria-labelledby="game-tab-about" aria-label="About">
          <section className="section" aria-label="Versions">
            <h2>Versions</h2>
            <ul className="versions">
              {page.versions.map((v) => (
                <li key={v.version} className={v.current ? "current" : undefined}>
                  {v.version} · {new Date(v.at).toLocaleDateString()}
                  {v.current ? " (latest)" : ""}{" "}
                  <button type="button" className="link" onClick={() => play(v.playUrl)}>
                    Play this version
                  </button>
                </li>
              ))}
            </ul>
          </section>
          <GameLicences key={slug} load={() => api.recipe(slug, { k, seat }).then((r) => r.assets)} />
        </div>
      )}
      {tab === "recipe" && (
        <div role="tabpanel" id="game-panel-recipe" aria-labelledby="game-tab-recipe" aria-label="Recipe">
          {recipe ? <RecipeView recipe={recipe} /> : <p>Loading the recipe…</p>}
        </div>
      )}
      {tab === "credits" && (
        <div role="tabpanel" id="game-panel-credits" aria-labelledby="game-tab-credits" aria-label="Credits tab">
          <Credits page={page} />
        </div>
      )}
    </div>
  );
}

const VIS: { v: Visibility; label: string; hint: string }[] = [
  { v: "private", label: "Only our party", hint: "friends who made it" },
  { v: "link", label: "Friends with the link", hint: "not listed in the gallery" },
  { v: "public", label: "Public", hint: "listed in the gallery for everyone" },
];

function PublishForm({ api, game, onDone }: { api: GalleryApi; game: MyPublishable; onDone: (url: string) => void }) {
  const built = game.versions.filter((v) => v.hasBuild);
  const p = game.published;
  const [form, setForm] = useState<PublishInput>({
    version: built[0]?.version ?? "",
    title: p?.title ?? game.suggested.title,
    pitch: p?.pitch ?? game.suggested.pitch,
    tags: p?.tags ?? [],
    visibility: p?.visibility ?? "public",
    contentLevel: p?.contentLevel ?? "everyone",
    cover: "screenshot",
  });
  const [tags, setTags] = useState((p?.tags ?? []).join(", "));
  const [busy, setBusy] = useState(false);
  const [issues, setIssues] = useState<PublishIssue[]>();
  const [error, setError] = useState<string>();
  const set = <K extends keyof PublishInput>(k: K, v: PublishInput[K]) => setForm((f) => ({ ...f, [k]: v }));

  if (!game.versions.length) return <p className="lead">No versions yet. Start a playtest in the party to freeze version 1.</p>;
  return (
    <form
      className="publish-form"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setIssues(undefined);
        setError(undefined);
        try {
          const r = await api.publish(game.gameId, {
            ...form,
            tags: tags
              .split(",")
              .map((t) => t.trim())
              .filter(Boolean)
              .slice(0, 8),
          });
          onDone(r.url);
        } catch (err) {
          if (err instanceof PublishBlocked) setIssues(err.issues);
          else setError(errText(err));
        } finally {
          setBusy(false);
        }
      }}
    >
      <label>
        Version
        <select value={form.version} onChange={(e) => set("version", e.target.value)}>
          {game.versions.map((v) => (
            <option key={v.version} value={v.version} disabled={!v.hasBuild}>
              {v.version} · {v.date.slice(0, 10)} · {v.message}
              {v.hasBuild ? "" : " (no build yet)"}
            </option>
          ))}
        </select>
      </label>
      <label>
        Title
        <input value={form.title} maxLength={80} required onChange={(e) => set("title", e.target.value)} />
      </label>
      <label>
        One-line pitch
        <input value={form.pitch} maxLength={160} required onChange={(e) => set("pitch", e.target.value)} />
      </label>
      <label>
        Tags (comma separated){game.suggested.genre ? ` · genre: ${game.suggested.genre}` : ""}
        <input value={tags} onChange={(e) => setTags(e.target.value)} placeholder="co-op, short, cozy" />
      </label>
      <fieldset className="modes">
        <legend>Who can see it</legend>
        {VIS.map((o) => (
          <label key={o.v} className="mode">
            <input type="radio" name="visibility" checked={form.visibility === o.v} onChange={() => set("visibility", o.v)} />
            <span>
              {o.label} <span className="hint">({o.hint})</span>
            </span>
          </label>
        ))}
      </fieldset>
      <label>
        Content level
        <select value={form.contentLevel} onChange={(e) => set("contentLevel", e.target.value as ContentLevel)}>
          {LEVELS.map((l) => (
            <option key={l.level} value={l.level}>
              {l.label}
            </option>
          ))}
        </select>
      </label>
      <fieldset className="modes">
        <legend>Cover</legend>
        <label className="mode">
          <input type="radio" name="cover" checked={form.cover === "screenshot"} onChange={() => set("cover", "screenshot")} /> Newest screenshot
        </label>
        <label className="mode">
          <input type="radio" name="cover" checked={form.cover === "generate"} onChange={() => set("cover", "generate")} /> Make a new cover picture
        </label>
        {p?.coverUrl && (
          <label className="mode">
            <input type="radio" name="cover" checked={form.cover === "keep"} onChange={() => set("cover", "keep")} /> Keep the current cover
          </label>
        )}
      </fieldset>
      {issues && (
        <div role="alert" className="notice notice-error issues">
          <div>
            <strong>Change these first:</strong>
            <ul className="md-list">
              {issues.map((i, n) => (
                <li key={n}>
                  {i.field}: {i.message}
                  {i.fix ? ` ${i.fix}` : ""}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
      {error && (
        <p role="alert" className="notice notice-error">
          {error}
        </p>
      )}
      <button type="submit" disabled={busy || !built.length}>
        {busy ? "Publishing…" : p?.live ? "Publish this version" : "Publish"}
      </button>
    </form>
  );
}

/** /me/publish: the host picks a game and version, sets title, pitch, cover, tags and visibility, and publishes or unpublishes. */
export function PublishPage({ api }: { api: GalleryApi }) {
  const [params, setParams] = useSearchParams();
  const [data, setData] = useState<{ games: MyPublishable[]; checks: string }>();
  const [error, setError] = useState<string>();
  const [signedOut, setSignedOut] = useState(false);
  const [n, setN] = useState(0);
  const [done, setDone] = useState<string>();
  const pick = params.get("game");

  useEffect(() => {
    api.mine().then(setData, (e: unknown) => {
      if ((e as { status?: number }).status === 401) setSignedOut(true);
      else setError(errText(e));
    });
  }, [api, n]);

  if (signedOut)
    return (
      <div className="page narrow">
        <h1>Publish a game</h1>
        <p className="lead">Publishing needs an account. Save your stuff with a passkey first; your party comes along.</p>
        <Link className="button" to="/account">
          Save my stuff or sign in
        </Link>
      </div>
    );
  if (!data) return <div className="page narrow">{error ? <p role="alert" className="notice notice-error">{error}</p> : "Loading…"}</div>;
  const game = data.games.find((g) => g.gameId === pick);

  return (
    <div className="page narrow publish">
      <h1>Publish a game</h1>
      {data.games.length === 0 && <p className="lead">Only the host of a party can publish its game. Games you host show up here once they have a version.</p>}
      {!game && (
        <ul className="game-list" aria-label="Your games">
          {data.games.map((g) => (
            <li key={g.gameId} className="card game-row" aria-label={g.published?.title ?? g.suggested.title}>
              <div>
                <strong>{g.published?.title ?? g.suggested.title}</strong>
                <div className="hint">
                  {g.published ? (g.published.live ? `Published ${g.published.version} · ${g.published.visibility}` : "Unpublished") : "Not published"} · {g.versions.length} version
                  {g.versions.length === 1 ? "" : "s"}
                </div>
              </div>
              <button type="button" onClick={() => {
                setDone(undefined);
                setParams({ game: g.gameId });
              }}>
                {g.published?.live ? "Edit" : "Publish"}
              </button>
            </li>
          ))}
        </ul>
      )}
      {game && (
        <>
          <p className="crumbs">
            <button type="button" className="link" onClick={() => setParams({})}>
              ← All your games
            </button>
          </p>
          <h2>{game.published?.title ?? game.suggested.title}</h2>
          {data.checks === "stub" && <p className="hint">Automatic safety checks are not switched on for this server yet.</p>}
          {game.published?.live && (
            <div className="row actions-row">
              <Link className="button secondary" to={game.published.url}>
                Open the game page
              </Link>
              <button
                type="button"
                className="secondary"
                onClick={async () => {
                  try {
                    await api.unpublish(game.gameId);
                    setDone(undefined);
                    setN((x) => x + 1);
                  } catch (e) {
                    setError(errText(e));
                  }
                }}
              >
                Unpublish
              </button>
            </div>
          )}
          {error && (
            <p role="alert" className="notice notice-error">
              {error}
            </p>
          )}
          {done && (
            <p role="status" className="notice">
              Published! <Link to={done}>Open the game page</Link>
            </p>
          )}
          <PublishForm
            key={`${game.gameId}-${n}`}
            api={api}
            game={game}
            onDone={(url) => {
              setDone(url);
              setN((x) => x + 1);
            }}
          />
        </>
      )}
    </div>
  );
}
