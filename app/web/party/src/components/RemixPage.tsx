import { useEffect, useId, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router";
import type { PartyMode } from "@buildparty/protocol";
import { saveSeat } from "../lib/seat";
import { inviteLink } from "../net/api";
import { creditLine, httpRemixApi, type ChainLink, type RemixApi, type RemixInfo } from "../net/remix";
import { ModePicker, NameForm } from "./JoinPage";
import { initial, seatStyle } from "./ui";
import "./home/home.css";

const defaultApi = httpRemixApi();

/** The credit chain, nearest first. Removed links show no title or link. */
export function CreditChain({ chain }: { chain: ChainLink[] }) {
  if (!chain.length) return null;
  return (
    <ol className="credit-chain credit-chips" aria-label="Credit chain">
      {chain.map((l, i) => (
        <li key={i} className={l.status === "removed" ? "removed" : undefined}>
          {l.status === "ok" && l.gameId ? (
            <>
              {i === 0 ? "Remix of " : "which remixed "}
              <a href={`/remix/${encodeURIComponent(l.gameId)}`}>{l.title}</a>
              {l.authors.length ? ` by ${l.authors.join(", ")}` : ""}
            </>
          ) : (
            creditLine(l, i === 0)
          )}
        </li>
      ))}
    </ol>
  );
}

/**
 * /remix/:gameId (T-30, restyled by UI-6): what the game is, who made it and what it remixed,
 * its remixes, and the Remix button. T-29's game page links here
 * (`remixUrl`) or embeds <RemixPanel>.
 */
export function RemixPage({ api = defaultApi }: { api?: RemixApi }) {
  const { gameId = "" } = useParams();
  const [params] = useSearchParams();
  const [info, setInfo] = useState<RemixInfo>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    let live = true;
    api.info(gameId).then(
      (i) => live && setInfo(i),
      (e: unknown) => live && setError(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      live = false;
    };
  }, [api, gameId]);
  if (error) {
    return (
      <div className="page narrow">
        <h1>Remix</h1>
        <p role="alert" className="notice notice-error">
          {error}
        </p>
      </div>
    );
  }
  if (!info) return <p className="page narrow">Loading…</p>;
  return <RemixPanel info={info} api={api} version={params.get("version") ?? undefined} />;
}

export function RemixPanel({ info, api, version }: { info: RemixInfo; api: RemixApi; version?: string }) {
  const navigate = useNavigate();
  const [tab, setTab] = useState<"about" | "remixes">("about");
  const [mode, setMode] = useState<PartyMode>("everyone");
  const [start, setStart] = useState<"fresh" | "world">("fresh");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const id = useId();
  return (
    <div className="page narrow remix-page remix-page-v2">
      <header className="remix-hero">
        <p className="kicker">Remix with friends</p>
        <h1>{info.title}</h1>
        <p className="lead">{info.pitch}</p>
        {info.authors.length > 0 && (
          <div className="makers">
            <span className="avatar-stack" aria-hidden="true">
              {info.authors.slice(0, 6).map((n, i) => (
                <span key={i} className="seat-avatar small" style={seatStyle(i)}>
                  {initial(n)}
                </span>
              ))}
            </span>
            <p className="made-by">Made by {info.authors.join(", ")}</p>
          </div>
        )}
        <CreditChain chain={info.chain} />
      </header>
      <div role="tablist" aria-label="Game views" className="tabs">
        <button type="button" role="tab" aria-selected={tab === "about"} onClick={() => setTab("about")}>
          Remix it
        </button>
        <button type="button" role="tab" aria-selected={tab === "remixes"} onClick={() => setTab("remixes")}>
          Remixes ({info.remixCount})
        </button>
      </div>
      {tab === "remixes" ? (
        <section role="tabpanel" aria-label="Remixes">
          {info.remixes.length ? (
            <ul className="remixes">
              {info.remixes.map((r) => (
                <li key={r.gameId}>
                  <a href={`/remix/${encodeURIComponent(r.gameId)}`}>{r.title}</a>
                  {r.authors.length ? ` by ${r.authors.join(", ")}` : ""}
                </li>
              ))}
            </ul>
          ) : (
            <p className="lead">{info.remixCount ? "No public remixes yet." : "Nobody has remixed this game yet. Be the first!"}</p>
          )}
        </section>
      ) : info.blocked ? (
        <section role="tabpanel" aria-label="Remix it">
          <p role="alert" className="notice notice-warn">
            {info.blocked}
          </p>
        </section>
      ) : (
        <section role="tabpanel" aria-label="Remix it">
          <p>Start a party on top of this game: your friends join, the Director shows what the game is, and you change what you like.</p>
          <NameForm
            busy={busy}
            submitLabel="Remix"
            extra={
              <>
                <fieldset className="modes" aria-labelledby={`${id}-start`}>
                  <legend id={`${id}-start`}>Where do you start?</legend>
                  <label className="mode">
                    <input type="radio" name={`${id}-start`} checked={start === "fresh"} onChange={() => setStart("fresh")} />
                    <span>
                      <strong>Start fresh</strong> <small>their game, a new world</small>
                    </span>
                  </label>
                  <label className="mode">
                    <input type="radio" name={`${id}-start`} disabled={!info.hasWorld} checked={start === "world"} onChange={() => setStart("world")} />
                    <span>
                      <strong>Start from their world</strong> <small>{info.hasWorld ? "their world as it was when they published" : "no world was saved with this version: start fresh only"}</small>
                    </span>
                  </label>
                </fieldset>
                <ModePicker mode={mode} onChange={setMode} />
              </>
            }
            onSubmit={async (name) => {
              setBusy(true);
              setError(undefined);
              try {
                const p = await api.remix(info.gameId, { hostName: name, mode, start, ...(version ? { version } : {}) });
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
              Could not start the remix: {error}
            </p>
          )}
        </section>
      )}
    </div>
  );
}

/** The lobby's line about the game a remix party starts from. */
export function RemixBanner({ partyId, api = defaultApi }: { partyId: string; api?: RemixApi }) {
  const [r, setR] = useState<Awaited<ReturnType<RemixApi["forParty"]>>>();
  useEffect(() => {
    let live = true;
    api.forParty(partyId).then(
      (x) => live && setR(x),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [api, partyId]);
  if (!r) return null;
  const o = r.original;
  return (
    <section className="remix-banner" aria-label="Remixing">
      <p>
        <strong>{o.status === "ok" ? `Remixing ${o.title}` : "Remixing a game (original removed)"}</strong>
        {o.authors.length ? ` by ${o.authors.join(", ")}` : ""}
      </p>
      {o.pitch && <p className="remix-pitch">{o.pitch}</p>}
      <p className="lead">When the host starts ideating, the Director shows what this game is and asks what you want to change.</p>
    </section>
  );
}
