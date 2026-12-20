import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Sheet } from "../components/ui";
import { LibraryError, type AssetChange, type AssetColour, type LibraryApi, type LibraryItem, type LibraryPage, type LibraryQuery } from "./api";
import "./assets-browser.css";

const KIND_LABEL: Record<LibraryItem["kind"], string> = { "3d": "3D models", "2d": "Sprites", texture: "Textures", audio: "Sounds", font: "Fonts" };
const KIND_ONE: Record<LibraryItem["kind"], string> = { "3d": "3D model", "2d": "Sprite", texture: "Texture", audio: "Sound", font: "Font" };
const KIND_ICON: Record<LibraryItem["kind"], string> = { "3d": "🧊", "2d": "👾", texture: "🧱", audio: "🔊", font: "🔤" };
const STYLE_LABEL = (t: string) => { const s = t.replace(/-/g, " "); return s.charAt(0).toUpperCase() + s.slice(1); };

export interface AssetBrowserProps {
  api: LibraryApi;
  /** Scrolls the Board to a card (after a pin or an idea card). */
  onShowCard?: (cardId: string) => void;
}

/**
 * UI-8: "pick a character, then change it". A grid of the free library with
 * filters for kind, style and licence plus search; a tile opens a sheet with
 * "Start from this" (an asset card on the Board that friends vote on) and
 * "Change these things" (a recolour, a swap or, with an image key only, an
 * edit from a reference) for the Asset Scout.
 */
export function AssetBrowser({ api, onShowCard }: AssetBrowserProps) {
  const id = useId();
  const [query, setQuery] = useState<LibraryQuery>({});
  const [text, setText] = useState("");
  const [page, setPage] = useState<LibraryPage>();
  const [items, setItems] = useState<LibraryItem[]>([]);
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState<LibraryItem>();
  // No library on this server (none built yet): the panel stays out of the way.
  const [off, setOff] = useState(false);
  const req = useRef(0);

  useEffect(() => {
    const n = ++req.current;
    setLoading(true);
    api
      .browse(query)
      .then((p) => {
        if (n !== req.current) return;
        setPage(p);
        setItems((prev) => (query.offset ? [...prev, ...p.items] : p.items));
        setError(undefined);
      })
      .catch((e: Error) => {
        if (n !== req.current) return;
        if (e instanceof LibraryError && e.code === "no-library") setOff(true);
        else setError(e.message);
      })
      .finally(() => n === req.current && setLoading(false));
  }, [api, query]);

  // Search as you type, after a short pause.
  useEffect(() => {
    const t = setTimeout(() => setQuery((q) => (q.q ?? "") === text.trim() ? q : { ...q, q: text.trim() || undefined, offset: undefined }), 300);
    return () => clearTimeout(t);
  }, [text]);

  const set = (patch: Partial<LibraryQuery>) => setQuery((q) => ({ ...q, ...patch, offset: undefined }));
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    set({ q: text.trim() || undefined });
  };

  if (off) return null;
  return (
    <section aria-labelledby={id} className="section asset-browser" data-testid="asset-browser">
      <h2 id={id}>Asset library</h2>
      <p className="asset-hint">Pick a character or prop from free art, then change it. Your friends vote on what you pin.</p>
      <form role="search" className="asset-search" onSubmit={onSubmit}>
        <label htmlFor={`${id}-q`} className="visually-hidden">
          Search the library
        </label>
        <input id={`${id}-q`} type="search" placeholder="Search: knight, crate, slime…" value={text} onChange={(e) => setText(e.target.value)} data-testid="asset-search" />
      </form>
      {page && (
        <div className="asset-filters">
          <div role="group" aria-label="Kind" className="asset-chips">
            <Chip on={!query.kind} onClick={() => set({ kind: undefined })} label="Everything" />
            {page.facets.kinds.map((k) => (
              <Chip key={k.kind} on={query.kind === k.kind} onClick={() => set({ kind: query.kind === k.kind ? undefined : k.kind })} label={KIND_LABEL[k.kind] ?? k.kind} testId={`asset-kind-${k.kind}`} />
            ))}
          </div>
          {page.facets.styles.length > 0 && (
            <div role="group" aria-label="Style" className="asset-chips">
              {page.facets.styles.slice(0, 8).map((s) => (
                <Chip key={s.tag} on={query.style === s.tag} onClick={() => set({ style: query.style === s.tag ? undefined : s.tag })} label={STYLE_LABEL(s.tag)} testId={`asset-style-${s.tag}`} />
              ))}
            </div>
          )}
          <div role="group" aria-label="Licence" className="asset-chips">
            <Chip on={query.licence === "A"} onClick={() => set({ licence: query.licence === "A" ? undefined : "A" })} label="Free to remix only (CC0)" testId="asset-licence-cc0" />
          </div>
        </div>
      )}
      {error && (
        <p className="notice notice-warn" role="status">
          {error}
        </p>
      )}
      <p className="asset-count" aria-live="polite">
        {loading && !page ? "Loading the library…" : page ? `${page.total} ${page.total === 1 ? "asset" : "assets"}` : ""}
      </p>
      {page && items.length === 0 && !loading && <p className="empty">Nothing matches. Try another word or fewer filters.</p>}
      <ul className="asset-grid" aria-label="Library assets">
        {items.map((it) => (
          <li key={it.id}>
            <Tile item={it} src={api.previewUrl(it)} onOpen={() => setOpen(it)} />
          </li>
        ))}
      </ul>
      {page && items.length < page.total && (
        <button type="button" className="secondary asset-more" disabled={loading} onClick={() => setQuery((q) => ({ ...q, offset: items.length }))}>
          Show more
        </button>
      )}
      <AssetSheet api={api} item={open} onClose={() => setOpen(undefined)} onShowCard={onShowCard} />
    </section>
  );
}

function Chip({ on, onClick, label, testId }: { on: boolean; onClick: () => void; label: string; testId?: string }) {
  return (
    <button type="button" className={`asset-chip${on ? " is-on" : ""}`} aria-pressed={on} onClick={onClick} data-testid={testId}>
      {label}
    </button>
  );
}

function Picture({ item, src, big }: { item: LibraryItem; src?: string; big?: boolean }) {
  const [broken, setBroken] = useState(false);
  return src && !broken ? (
    <img className={`asset-pic${big ? " is-big" : ""}${item.styleTags.includes("pixel-art") ? " is-pixel" : ""}`} src={src} alt="" loading="lazy" onError={() => setBroken(true)} />
  ) : (
    <span className={`asset-pic asset-pic-icon${big ? " is-big" : ""}`} aria-hidden="true">
      {KIND_ICON[item.kind] ?? "📦"}
    </span>
  );
}

function Tile({ item, src, onOpen }: { item: LibraryItem; src?: string; onOpen: () => void }) {
  const lic = item.licenceClass === "A" ? "CC0" : "Credit";
  return (
    <button type="button" className="asset-tile" data-testid="asset-tile" data-asset-id={item.id} onClick={onOpen}>
      <Picture item={item} src={src} />
      <span className="asset-name">{item.name}</span>
      <span className="asset-meta">
        <span className="asset-pack">
          <span className="visually-hidden">{KIND_ONE[item.kind] ?? item.kind} from </span>
          {item.pack}
        </span>
        <span className={`asset-lic lic-${item.licenceClass}`}>
          {lic}
          <span className="visually-hidden">{item.licenceClass === "A" ? ", free to remix" : ", free with credit"}</span>
        </span>
      </span>
    </button>
  );
}

type Step = { at: "info" } | { at: "change" } | { at: "done"; text: string; cardId?: string };

function AssetSheet({ api, item, onClose, onShowCard }: { api: LibraryApi; item?: LibraryItem; onClose: () => void; onShowCard?: (cardId: string) => void }) {
  const [step, setStep] = useState<Step>({ at: "info" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  useEffect(() => {
    setStep({ at: "info" });
    setError(undefined);
  }, [item?.id]);
  const pin = useCallback(async () => {
    if (!item) return;
    setBusy(true);
    setError(undefined);
    try {
      const r = await api.pin(item.id);
      setStep({ at: "done", text: r.already ? "It's already on the Board. Friends can vote on it there." : "Pinned to the Board. Your friends can vote on it now.", cardId: r.cardId });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }, [api, item]);
  if (!item) return null;
  return (
    <Sheet open title={item.name} onClose={onClose} testId="asset-sheet">
      <div className="asset-detail">
        <Picture item={item} src={api.previewUrl(item)} big />
        <p className="asset-by">
          {KIND_ONE[item.kind] ?? item.kind} from <strong>{item.pack}</strong> by {item.author}
          {item.triangles ? ` · ${item.triangles} triangles` : ""}
        </p>
        <p className="asset-licence">
          <span className={`asset-lic lic-${item.licenceClass}`}>{item.licenceClass === "A" ? "CC0" : "Credit"}</span>{" "}
          {item.licenceClass === "A" ? "Free to use and remix, no credit needed." : `Free to use with this credit: ${item.credit}`}{" "}
          <a href={item.pageUrl} target="_blank" rel="noopener noreferrer">
            Source page
          </a>
        </p>
      </div>
      {error && (
        <p className="notice notice-warn" role="alert">
          {error}
        </p>
      )}
      {step.at === "info" && (
        <div className="asset-actions">
          <button type="button" data-testid="asset-pin" disabled={busy} onClick={() => void pin()}>
            Start from this
          </button>
          <button type="button" className="secondary" data-testid="asset-change-open" onClick={() => setStep({ at: "change" })}>
            Change these things
          </button>
        </div>
      )}
      {step.at === "change" && (
        <ChangeForm
          api={api}
          item={item}
          onBack={() => setStep({ at: "info" })}
          onDone={(text, cardId) => setStep({ at: "done", text, cardId })}
          onError={setError}
        />
      )}
      {step.at === "done" && (
        <div className="asset-done" role="status" data-testid="asset-done">
          <p>{step.text}</p>
          <div className="asset-actions">
            {step.cardId && onShowCard && (
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  onClose();
                  onShowCard(step.cardId!);
                }}
              >
                See it on the Board
              </button>
            )}
            <button type="button" className="secondary" onClick={() => setStep({ at: "info" })}>
              Back
            </button>
          </div>
        </div>
      )}
    </Sheet>
  );
}

function ChangeForm({ api, item, onBack, onDone, onError }: { api: LibraryApi; item: LibraryItem; onBack: () => void; onDone: (text: string, cardId?: string) => void; onError: (e?: string) => void }) {
  const id = useId();
  const [colours, setColours] = useState<AssetColour[]>();
  const [editOk, setEditOk] = useState(false);
  const [mode, setMode] = useState<AssetChange["type"]>(item.recolourable ? "recolour" : "swap");
  const [to, setTo] = useState<Record<string, string>>({});
  const [swapQ, setSwapQ] = useState("");
  const [swaps, setSwaps] = useState<LibraryItem[]>([]);
  const [swapTo, setSwapTo] = useState<string>();
  const [prompt, setPrompt] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    api
      .item(item.id)
      .then((r) => {
        if (!live) return;
        setColours(r.colours);
        setEditOk(r.editAvailable);
      })
      .catch(() => live && setColours([]));
    return () => {
      live = false;
    };
  }, [api, item.id]);

  useEffect(() => {
    if (mode !== "swap") return;
    let live = true;
    const t = setTimeout(() => {
      api
        .browse({ kind: item.kind, q: swapQ.trim() || undefined })
        .then((p) => live && setSwaps(p.items.filter((x) => x.id !== item.id).slice(0, 8)))
        .catch(() => live && setSwaps([]));
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [api, item.id, item.kind, mode, swapQ]);

  const change: AssetChange | undefined =
    mode === "recolour"
      ? Object.keys(to).length
        ? { type: "recolour", swaps: Object.entries(to).map(([from, t]) => ({ from, to: t })) }
        : undefined
      : mode === "swap"
        ? swapTo
          ? { type: "swap", to: swapTo }
          : undefined
        : prompt.trim().length >= 3
          ? { type: "edit", prompt: prompt.trim() }
          : undefined;

  const send = async (e: FormEvent) => {
    e.preventDefault();
    if (!change) return;
    setBusy(true);
    onError(undefined);
    try {
      const r = await api.change(item.id, change, note.trim() || undefined);
      onDone(
        r.where === "task" ? "Sent. Your buddy asks you to confirm, then the Asset Scout makes the change in the game." : "Added to the Board as an idea on this asset. The Asset Scout makes it when the game is built.",
        r.where === "board" ? r.cardId : undefined,
      );
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="asset-change" onSubmit={(e) => void send(e)} data-testid="asset-change">
      <fieldset className="asset-modes">
        <legend>What should change?</legend>
        <label className={`asset-mode${!item.recolourable ? " is-off" : ""}`}>
          <input type="radio" name={`${id}-m`} checked={mode === "recolour"} disabled={!item.recolourable} onChange={() => setMode("recolour")} data-testid="mode-recolour" />
          <span>Recolour it{!item.recolourable ? " (sprites and models only)" : ""}</span>
        </label>
        <label className="asset-mode">
          <input type="radio" name={`${id}-m`} checked={mode === "swap"} onChange={() => setMode("swap")} data-testid="mode-swap" />
          <span>Swap it for another</span>
        </label>
        <label className={`asset-mode${!editOk ? " is-off" : ""}`}>
          <input type="radio" name={`${id}-m`} checked={mode === "edit"} disabled={!editOk} onChange={() => setMode("edit")} data-testid="mode-edit" />
          <span>Redraw it from a reference{!editOk ? " (needs an image key, off for now)" : ""}</span>
        </label>
      </fieldset>

      {mode === "recolour" && (
        <div className="asset-colours" role="group" aria-label="Colours">
          {colours === undefined && <p className="asset-hint">Reading its colours…</p>}
          {colours?.length === 0 && <p className="asset-hint">No colours to change found in this asset.</p>}
          {colours?.map((c) => (
            <div key={c.hex} className="asset-colour">
              <span className="asset-swatch" style={{ background: c.hex }} aria-hidden="true" />
              <span className="asset-colour-name">
                {c.material ?? c.hex}
                {c.material ? ` (${c.hex})` : ""}
              </span>
              <span aria-hidden="true">→</span>
              <input
                type="color"
                aria-label={`New colour for ${c.material ?? c.hex}`}
                value={to[c.hex] ?? c.hex}
                onChange={(e) => setTo((t) => (e.target.value.toLowerCase() === c.hex.toLowerCase() ? Object.fromEntries(Object.entries(t).filter(([k]) => k !== c.hex)) : { ...t, [c.hex]: e.target.value }))}
                data-testid="asset-colour-to"
              />
            </div>
          ))}
        </div>
      )}

      {mode === "swap" && (
        <div className="asset-swap">
          <label htmlFor={`${id}-sq`}>Swap for</label>
          <input id={`${id}-sq`} type="search" value={swapQ} placeholder={`Search ${KIND_LABEL[item.kind]?.toLowerCase() ?? "assets"}`} onChange={(e) => setSwapQ(e.target.value)} />
          <div role="radiogroup" aria-label="Swap for" className="asset-swap-list">
            {swaps.map((s) => (
              <label key={s.id} className={`asset-swap-item${swapTo === s.id ? " is-on" : ""}`}>
                <input type="radio" name={`${id}-s`} checked={swapTo === s.id} onChange={() => setSwapTo(s.id)} data-testid="asset-swap-option" />
                <Picture item={s} src={api.previewUrl(s)} />
                <span>{s.name}</span>
              </label>
            ))}
            {swaps.length === 0 && <p className="asset-hint">Nothing else of this kind yet.</p>}
          </div>
        </div>
      )}

      {mode === "edit" && (
        <label className="asset-note">
          <span>How should it look?</span>
          <textarea value={prompt} maxLength={300} rows={2} onChange={(e) => setPrompt(e.target.value)} />
        </label>
      )}

      <label className="asset-note">
        <span>Anything else for the Asset Scout? (optional)</span>
        <textarea value={note} maxLength={300} rows={2} onChange={(e) => setNote(e.target.value)} data-testid="asset-note" />
      </label>
      <div className="asset-actions">
        <button type="submit" disabled={!change || busy} data-testid="asset-change-send">
          Send to the Asset Scout
        </button>
        <button type="button" className="secondary" onClick={onBack}>
          Back
        </button>
      </div>
    </form>
  );
}
