// T-42: legal pages (drafts for the lawyer), the third-party licence page, the
// site footer, the sign-up consent line, the cookie notice and a game's asset
// licences. Texts: docs/legal/. Licence data: tools/licenses (virtual:bp-licenses).
import { useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router";
import { assetLicences } from "../../../tools/licenses/assets.mjs";
import type { LicenceReport } from "../../../tools/licenses/licenses.mjs";
import { LegalMarkdown } from "./LegalMarkdown";
import { LEGAL_PAGES, legalPage } from "./pages";
import "./legal.css";

export const COOKIE_NOTICE_KEY = "buildparty.cookie-notice";

function DraftBanner() {
  return (
    <aside className="legal-draft" role="note" aria-label="Draft">
      <strong>DRAFT, needs lawyer review.</strong> Not legal advice. This page is a working draft and is not in force yet.
    </aside>
  );
}

/** The Markdown without its own draft quote (the banner says it) and with its first heading split off. */
function body(text: string): { heading?: string; rest: string } {
  const lines = text.split("\n");
  const out: string[] = [];
  let heading: string | undefined;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!;
    if (heading === undefined && /^# /.test(l)) {
      heading = l.slice(2).trim();
      continue;
    }
    if (l.startsWith(">")) {
      const quote: string[] = [];
      while (i < lines.length && lines[i]!.startsWith(">")) quote.push(lines[i++]!);
      i--;
      if (/needs lawyer review/i.test(quote.join(" "))) continue;
      out.push(...quote);
      continue;
    }
    out.push(l);
  }
  return { heading, rest: out.join("\n") };
}

export function LegalDoc() {
  const { page = "" } = useParams();
  const def = legalPage(page);
  useEffect(() => {
    if (def) document.title = `${def.title} · BuildParty`;
  }, [def]);
  if (!def)
    return (
      <main className="page narrow legal">
        <p>No legal page called “{page}”.</p>
        <Link to="/legal">All legal pages</Link>
      </main>
    );
  const { heading, rest } = body(def.text);
  return (
    <main className="page narrow legal">
      <p className="crumbs">
        <Link to="/legal">Legal</Link>
      </p>
      <h1>{def.title}</h1>
      <DraftBanner />
      {heading && heading !== def.title && <p className="lead">{heading}</p>}
      <LegalMarkdown text={rest} />
    </main>
  );
}

export function LegalIndex() {
  return (
    <main className="page narrow legal">
      <h1>Legal</h1>
      <DraftBanner />
      <ul className="legal-index">
        {LEGAL_PAGES.map((p) => (
          <li key={p.slug}>
            <Link to={`/legal/${p.slug}`}>{p.title}</Link>
          </li>
        ))}
        <li>
          <Link to="/legal/licenses">Third-party licences</Link>
        </li>
      </ul>
    </main>
  );
}

export function LicencesPage() {
  const [report, setReport] = useState<LicenceReport>();
  const [error, setError] = useState(false);
  const [q, setQ] = useState("");
  useEffect(() => {
    document.title = "Third-party licences · BuildParty";
    let live = true;
    import("virtual:bp-licenses").then(
      (m) => live && setReport(m.default),
      () => live && setError(true),
    );
    return () => {
      live = false;
    };
  }, []);
  const npm = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (report?.npm ?? []).filter((p) => !needle || p.name.toLowerCase().includes(needle) || p.license.toLowerCase().includes(needle));
  }, [report, q]);
  const counts = useMemo(() => {
    const c = new Map<string, number>();
    for (const p of report?.npm ?? []) c.set(p.license, (c.get(p.license) ?? 0) + 1);
    return [...c.entries()].sort((a, b) => b[1] - a[1]);
  }, [report]);

  return (
    <main className="page legal legal-wide">
      <p className="crumbs">
        <Link to="/legal">Legal</Link>
      </p>
      <h1>Third-party licences</h1>
      <p className="lead">
        BuildParty is built on other people's open work. This list is made from the code itself each time the site is built: borrowed code and art, the engines and
        tools we run, game kits, and every software package the service runs on. Each game's own asset licences are on its page.
      </p>
      {error && <p className="notice notice-error">Couldn't load the licence list. Reload to try again.</p>}
      {!report && !error && <p>Loading…</p>}
      {report && (
        <>
          <h2>Borrowed code and art</h2>
          <div className="legal-table">
            <table aria-label="Borrowed code and art">
              <thead>
                <tr>
                  <th scope="col">Name</th>
                  <th scope="col">Licence</th>
                  <th scope="col">What we use</th>
                </tr>
              </thead>
              <tbody>
                {report.vendor.map((v) => (
                  <tr key={v.name}>
                    <td>{/^https:\/\//.test(v.source) ? <a href={v.source} target="_blank" rel="noopener noreferrer">{v.name}</a> : v.name}</td>
                    <td>{v.license}</td>
                    <td>{v.use.replace(/`/g, "")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <h2>Engines and tools</h2>
          <div className="legal-table">
            <table aria-label="Engines and tools">
              <thead>
                <tr>
                  <th scope="col">Name</th>
                  <th scope="col">Licence</th>
                  <th scope="col">What it does</th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {report.tools.map((t) => (
                  <tr key={t.name}>
                    <td>{t.name}</td>
                    <td>
                      <a href={t.url} target="_blank" rel="noopener noreferrer">
                        {t.license}
                      </a>
                    </td>
                    <td>{t.use}</td>
                    <td>
                      {t.status}
                      {t.version ? ` · ${t.version}` : ""}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <h2>Game kits</h2>
          <ul className="legal-kits">
            {report.kits.map((k) => (
              <li key={k.name}>
                <strong>{k.name}</strong>: {k.text.replace(/[`<>]/g, "")}
              </li>
            ))}
          </ul>

          {report.games.length > 0 && (
            <>
              <h2>Sample game assets</h2>
              {report.games.map((g) => (
                <AssetList key={g.game} label={`${g.game} assets`} groups={g.assets} />
              ))}
            </>
          )}

          <h2>Software packages</h2>
          <p>
            {report.npm.length} packages:{" "}
            {counts.map(([l, n], i) => (
              <span key={l}>
                {i > 0 && ", "}
                {l} ({n})
              </span>
            ))}
            .
          </p>
          <label className="legal-find">
            Find a package
            <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="name or licence" />
          </label>
          <div className="legal-table">
            <table aria-label="Software packages">
              <thead>
                <tr>
                  <th scope="col">Package</th>
                  <th scope="col">Version</th>
                  <th scope="col">Licence</th>
                </tr>
              </thead>
              <tbody>
                {npm.map((p) => (
                  <tr key={`${p.name}@${p.version}`}>
                    <td>{p.name}</td>
                    <td>{p.version}</td>
                    <td>{p.license}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </main>
  );
}

function AssetList({ groups, label }: { groups: { license: string; files: string[] }[]; label: string }) {
  return (
    <ul className="legal-assets" aria-label={label}>
      {groups.map((g) => (
        <li key={g.license}>
          <strong>{g.license}</strong> ({g.files.length} file{g.files.length === 1 ? "" : "s"})
          <span className="legal-files">{g.files.slice(0, 8).join(", ")}{g.files.length > 8 ? `, and ${g.files.length - 8} more` : ""}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * A game's asset licences, from its asset manifest (the recipe's `assets`, read
 * from `.buildparty/assets.json`). Loads only when opened.
 */
export function GameLicences({ load }: { load: () => Promise<readonly { file: string; license?: string }[]> }) {
  const [open, setOpen] = useState(false);
  const [groups, setGroups] = useState<{ license: string; files: string[] }[]>();
  const [error, setError] = useState(false);
  useEffect(() => {
    if (!open || groups || error) return;
    let live = true;
    load().then(
      (assets) => live && setGroups(assetLicences(assets)),
      () => live && setError(true),
    );
    return () => {
      live = false;
    };
  }, [open, groups, error, load]);
  return (
    <details className="game-licences" onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}>
      <summary>Licences</summary>
      {error ? (
        <p className="notice notice-error">Couldn't load this game's asset licences.</p>
      ) : !groups ? (
        <p>Loading…</p>
      ) : groups.length === 0 ? (
        <p>No generated assets are recorded for this game.</p>
      ) : (
        <AssetList groups={groups} label="Asset licences" />
      )}
      <p className="hint">
        Code and engine: the game's kit licence ships in its download. Everything BuildParty is built on: <Link to="/legal/licenses">Third-party licences</Link>.
      </p>
    </details>
  );
}

/** On every page. */
export function SiteFooter() {
  return (
    <footer className="site-footer">
      <CookieNotice />
      <nav aria-label="Legal">
        {LEGAL_PAGES.map((p) => (
          <Link key={p.slug} to={`/legal/${p.slug}`}>
            {p.short}
          </Link>
        ))}
        <Link to="/legal/licenses">Licences</Link>
      </nav>
    </footer>
  );
}

function seen(): boolean {
  try {
    return localStorage.getItem(COOKIE_NOTICE_KEY) === "1";
  } catch {
    return false;
  }
}

/** Essential cookies only, so this is a notice, not a consent banner. In the page flow, never over it. */
export function CookieNotice() {
  const [hidden, setHidden] = useState(seen);
  if (hidden) return null;
  return (
    <section className="cookie-notice" role="region" aria-label="Cookies">
      <p>
        BuildParty uses only essential cookies and browser storage (your sign-in, your party seats, your device id and a gallery play counter). No ads, no tracking.{" "}
        <Link to="/legal/cookies">About cookies</Link>
      </p>
      <button
        type="button"
        className="secondary"
        onClick={() => {
          try {
            localStorage.setItem(COOKIE_NOTICE_KEY, "1");
          } catch {
            // private mode: just hide it for now
          }
          setHidden(true);
        }}
      >
        OK
      </button>
    </section>
  );
}

/** Under the passkey sign-up button. */
export function SignupConsent() {
  return (
    <p className="hint signup-consent">
      By saving your stuff you agree to the <Link to="/legal/terms">Terms</Link> and the <Link to="/legal/privacy">Privacy Policy</Link>.
    </p>
  );
}
