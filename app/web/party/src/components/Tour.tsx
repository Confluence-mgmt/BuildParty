import { useId, useState } from "react";
import { markTourDone, tourDone } from "../lib/firstRun";

export const TOUR = [
  {
    title: "1. Ideate together",
    text: "Tell your buddy the game you'd love to play. It turns your idea into a pitch card, and the group votes on the Board.",
  },
  {
    title: "2. Realize together",
    text: "Pick the look, the controls and the plan in a few quick votes. The Director splits the work into lanes, one per friend.",
  },
  {
    title: "3. Implement together",
    text: "Agents build each lane while you play the live world. Spot something? Call it out and the right buddy fixes it.",
  },
] as const;

/**
 * T-43: a 3-card first-run tour, inline (never a blocking dialog), skippable,
 * and shown once per browser.
 */
export function Tour({ force = false }: { force?: boolean }) {
  const id = useId();
  const [open, setOpen] = useState(() => force || !tourDone());
  const [i, setI] = useState(0);
  if (!open) return null;
  const done = () => {
    markTourDone();
    setOpen(false);
  };
  const card = TOUR[i]!;
  const last = i === TOUR.length - 1;
  return (
    <section className="tour" aria-labelledby={`${id}-t`} aria-roledescription="tour">
      <p className="tour-step">
        Quick tour · {i + 1} of {TOUR.length}
      </p>
      <h2 id={`${id}-t`}>{card.title}</h2>
      <p>{card.text}</p>
      <div className="tour-dots" aria-hidden="true">
        {TOUR.map((_, k) => (
          <span key={k} className={k === i ? "on" : ""} />
        ))}
      </div>
      <div className="row">
        {i > 0 && (
          <button type="button" className="secondary" onClick={() => setI(i - 1)}>
            Back
          </button>
        )}
        <button type="button" onClick={() => (last ? done() : setI(i + 1))}>
          {last ? "Let's go" : "Next"}
        </button>
        {!last && (
          <button type="button" className="link" onClick={done}>
            Skip tour
          </button>
        )}
      </div>
    </section>
  );
}
