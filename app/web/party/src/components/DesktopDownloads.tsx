import { useState } from "react";
import type { DesktopLink } from "../net/gallery";

type State = "idle" | "building" | "failed";

/**
 * T-45: "Desktop download" on a game page: Windows, Linux and macOS
 * (unsigned). The server builds a version once (a few minutes the first
 * time), so a click asks it to get ready (`&prepare=1`), shows "Building…"
 * while it works, then starts the download.
 */
export function DesktopDownloads({ links, fetcher = (u: string) => fetch(u), go = (u: string) => window.location.assign(u), pollMs = 5000 }: { links: DesktopLink[]; fetcher?: (url: string) => Promise<Response>; go?: (url: string) => void; pollMs?: number }) {
  const [state, setState] = useState<Record<string, State>>({});
  const set = (p: string, s: State) => setState((x) => ({ ...x, [p]: s }));

  async function get(link: DesktopLink) {
    set(link.platform, "building");
    for (let i = 0; i < 120; i++) {
      let status = 0;
      try {
        status = (await fetcher(`${link.url}&prepare=1`)).status;
      } catch {
        status = 0;
      }
      if (status === 200) {
        set(link.platform, "idle");
        go(link.url);
        return;
      }
      if (status !== 202 && status !== 503) break;
      await new Promise((r) => setTimeout(r, pollMs));
    }
    set(link.platform, "failed");
  }

  if (!links.length) return null;
  const busy = Object.values(state).includes("building");
  return (
    <div className="row desktop-downloads" role="group" aria-label="Desktop download">
      <span className="muted">Desktop download:</span>
      {links.map((l) => (
        <button key={l.platform} type="button" className="secondary" title={l.note} disabled={busy} onClick={() => void get(l)}>
          {state[l.platform] === "building" ? `Building ${l.label}… (a few minutes the first time)` : l.label}
        </button>
      ))}
      {Object.entries(state).some(([, s]) => s === "failed") && (
        <p role="status" className="notice">
          The desktop build did not work this time. Try again in a few minutes.
        </p>
      )}
      {links.some((l) => l.unsigned) && <p className="muted small">macOS: not signed by Apple yet. Right-click the app and choose Open the first time.</p>}
    </div>
  );
}
