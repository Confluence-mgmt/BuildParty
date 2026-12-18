import { useId, useState } from "react";
import "./lobby.css";
import { useNavigate } from "react-router";
import type { PartyApi } from "../../net/api";
import { HttpError } from "../../lib/errors";

/** UI-2: "MOSS" in any case, spaces or a dash; four letters A to Z. */
export function cleanCode(typed: string): string | undefined {
  const c = typed.replace(/[\s-]/g, "").toUpperCase();
  return /^[A-Z]{4}$/.test(c) ? c : undefined;
}

/**
 * UI-2: join by room code (the 4-letter word a friend reads out). The code only
 * finds the party's invite: the join page that follows still asks for a name and
 * seats the friend through the normal invite flow.
 */
export function JoinByCode({ api, compact = false }: { api: Pick<PartyApi, "resolveCode">; compact?: boolean }) {
  const id = useId();
  const navigate = useNavigate();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const code = cleanCode(text);
  if (!api.resolveCode) return null;
  const resolve = api.resolveCode;

  return (
    <form
      className={`join-code${compact ? " compact" : ""}`}
      data-testid="join-by-code"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!code || busy) return;
        setBusy(true);
        setError(undefined);
        try {
          const info = await resolve(code);
          if (info.full) {
            setError("That party already has 6 people.");
            setBusy(false);
            return;
          }
          navigate(`/join/${encodeURIComponent(info.inviteToken)}`);
        } catch (err) {
          const status = err instanceof HttpError ? err.status : 0;
          setError(status === 429 ? "Too many tries. Wait a moment, then try again." : status === 404 ? `No party is using ${code} right now. Check the letters with your host.` : "Could not reach the party. Try again.");
          setBusy(false);
        }
      }}
    >
      <label htmlFor={id}>{compact ? "Have a room code?" : "Got a room code from a friend?"}</label>
      <div className="row">
        <input
          id={id}
          className="code-input display"
          data-testid="code-input"
          value={text}
          maxLength={9}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          enterKeyHint="go"
          placeholder="MOSS"
          aria-describedby={error ? `${id}-err` : undefined}
          onChange={(e) => setText(e.target.value.toUpperCase())}
        />
        <button type="submit" className="secondary" data-testid="code-join" disabled={!code || busy}>
          {busy ? "Finding…" : "Join"}
        </button>
      </div>
      {error && (
        <p id={`${id}-err`} role="alert" className="hint code-error">
          {error}
        </p>
      )}
    </form>
  );
}
