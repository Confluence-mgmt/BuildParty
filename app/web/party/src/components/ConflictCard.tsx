import { useId } from "react";

/**
 * T-51: the Board's conflict card. Two lanes changed the same lines: the
 * card says who wants what in plain words, shows each side's demo frame when
 * there is one, and lets the right people pick: the two owners first, then
 * the leader (leader mode) or everyone (a quick vote). The Director's pick
 * is marked and applies when the countdown ends; then the card shows what
 * was kept, why, and a one-tap Undo. Nothing is ever lost: the other version
 * is parked.
 *
 * The view mirrors ConflictCardView in server/mergequeue/src/director.ts.
 */
export type ConflictPick = "change" | "live" | "merged";
export type ConflictStage = "asking-owners" | "leader" | "vote" | "decided" | "timed-out" | "undone";

export interface ConflictCardData {
  id: string;
  text: string;
  files: string[];
  sides: { pick: "change" | "live"; ownerId?: string; name: string; title: string; taskId: string; frame?: string }[];
  options: { pick: ConflictPick; label: string }[];
  recommended: ConflictPick;
  recommendedWhy: string;
  stage: ConflictStage;
  deadlineAt: number;
  decided?: { pick: ConflictPick; by: string; why: string; decisionId: string; undoable: boolean };
}

export interface ConflictCardProps {
  card: ConflictCardData;
  /** The viewer's member id. */
  me?: string;
  /** Leader mode: the leader's id. */
  leaderId?: string;
  /** The viewer's pick so far (owners and voters), to show it as chosen. */
  myPick?: ConflictPick | "either";
  onPick: (cardId: string, pick: ConflictPick | "either") => void;
  onUndo: (decisionId: string) => void;
  /** For the countdown (tests pass a fixed clock). */
  now?: number;
}

/** Only images we made: data URLs of images, or https. */
export function safeFrame(src: string | undefined): string | undefined {
  if (!src) return undefined;
  if (/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(src)) return src;
  if (/^https:\/\//.test(src)) return src;
  return undefined;
}

export function countdown(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** Who may pick on this card right now. */
export function canPick(card: ConflictCardData, me: string | undefined, leaderId: string | undefined): boolean {
  if (!me) return false;
  if (card.stage === "asking-owners") return card.sides.some((s) => s.ownerId === me);
  if (card.stage === "leader") return me === leaderId;
  return card.stage === "vote";
}

const BY: Record<string, string> = {
  owners: "the two owners",
  leader: "the leader",
  vote: "the group vote",
  director: "the Director",
  timeout: "the Director (time ran out)",
  "clean-merge": "the Director (no overlap)",
};

export function ConflictCard({ card, me, leaderId, myPick, onPick, onUndo, now = Date.now() }: ConflictCardProps) {
  const id = useId();
  const open = card.stage === "asking-owners" || card.stage === "leader" || card.stage === "vote";
  const mayPick = open && canPick(card, me, leaderId);
  const owner = card.sides.find((s) => s.ownerId === me);
  const label = (p: ConflictPick) => {
    if (owner && card.stage === "asking-owners") {
      if (p === owner.pick) return "Keep mine";
      if (p !== "merged") return "Keep theirs";
    }
    return card.options.find((o) => o.pick === p)?.label ?? p;
  };
  const kept = card.decided && card.options.find((o) => o.pick === card.decided!.pick);
  return (
    <section aria-labelledby={id} className="section conflict-card" data-card-id={card.id} data-stage={card.stage}>
      <h2 id={id}>Two lanes changed the same thing</h2>
      <p className="conflict-text">{card.text}</p>
      <div className="conflict-sides">
        {card.sides.map((s) => {
          const src = safeFrame(s.frame);
          return (
            <figure key={s.pick} className="conflict-side" data-side={s.pick}>
              {src ? <img src={src} alt={`${s.name}'s version: ${s.title}`} width={160} height={90} /> : <div className="conflict-noframe" aria-hidden="true" />}
              <figcaption>
                <strong>{s.name}</strong>: {s.title}
                {s.pick === "live" && <span className="hint"> (in the game now)</span>}
              </figcaption>
            </figure>
          );
        })}
      </div>
      <p className="hint">Files: {card.files.join(", ")}</p>
      {open && (
        <>
          <p className="hint conflict-stage">
            {card.stage === "asking-owners" && "Asking both owners first."}
            {card.stage === "leader" && "The owners disagree: the leader decides."}
            {card.stage === "vote" && "The owners disagree: quick vote, everyone."}{" "}
            The Director's pick applies in <span className="conflict-countdown">{countdown(card.deadlineAt - now)}</span>.
          </p>
          <ul className="conflict-options" aria-label="Versions">
            {card.options.map((o) => (
              <li key={o.pick}>
                {mayPick ? (
                  <button type="button" aria-pressed={myPick === o.pick} onClick={() => onPick(card.id, o.pick)}>
                    {label(o.pick)}
                  </button>
                ) : (
                  <span>{o.label}</span>
                )}
                {o.pick === card.recommended && <span className="badge"> Director's pick: {card.recommendedWhy}</span>}
              </li>
            ))}
            {mayPick && card.stage === "asking-owners" && (
              <li>
                <button type="button" className="secondary" aria-pressed={myPick === "either"} onClick={() => onPick(card.id, "either")}>
                  Either is fine
                </button>
              </li>
            )}
          </ul>
        </>
      )}
      {card.decided && card.stage !== "undone" && (
        <div className="conflict-decided" role="status">
          <p>
            Kept <strong>{kept?.label ?? card.decided.pick}</strong>, decided by {BY[card.decided.by] ?? card.decided.by}: {card.decided.why}.
          </p>
          <p className="hint">Nothing is lost: the other version is parked, and its owner's buddy can turn it into a new task.</p>
          {card.decided.undoable && (
            <button type="button" onClick={() => onUndo(card.decided!.decisionId)}>
              Undo
            </button>
          )}
        </div>
      )}
      {card.stage === "undone" && (
        <p className="conflict-decided" role="status">
          Undone: the other version is coming back (it goes through the checks again).
        </p>
      )}
    </section>
  );
}
