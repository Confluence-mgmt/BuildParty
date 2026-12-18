import type { Phase } from "@buildparty/protocol";

/** The four steps of the cycle; the lobby comes before the first. */
export const PHASE_STEPS = [
  { phase: "ideate", label: "Ideate" },
  { phase: "realize", label: "Realize" },
  { phase: "implement", label: "Implement" },
  { phase: "play", label: "Play" },
] as const satisfies readonly { phase: Phase; label: string }[];

export interface PhaseBarProps {
  /** The party's phase. "lobby" marks nothing current. */
  phase: Phase;
  /** "bar" (desktop top bar, default) or "stepper" (phone: 4 dots plus the current step in words). */
  variant?: "bar" | "stepper";
}

/** UI-1: where the group is in Ideate, Realize, Implement, Play (spec 1.2). */
export function PhaseBar({ phase, variant = "bar" }: PhaseBarProps) {
  const at = PHASE_STEPS.findIndex((s) => s.phase === phase);
  const state = (i: number) => (i < at ? "done" : i === at ? "current" : "next");
  if (variant === "stepper") {
    return (
      <nav aria-label="Party phase" className="phase-stepper" data-testid="phase-bar">
        <ol>
          {PHASE_STEPS.map((s, i) => (
            <li key={s.phase} className={`phase-dot ${state(i)}`} aria-current={i === at ? "step" : undefined}>
              <span className="visually-hidden">{s.label}</span>
            </li>
          ))}
        </ol>
        <span className="phase-stepper-text" aria-hidden={at < 0 ? undefined : true}>
          {at < 0 ? "Lobby: waiting for friends" : `Step ${at + 1} of 4: ${PHASE_STEPS[at]!.label}`}
        </span>
      </nav>
    );
  }
  return (
    <nav aria-label="Party phase" className="phase-bar" data-testid="phase-bar">
      <ol>
        {PHASE_STEPS.map((s, i) => (
          <li key={s.phase} className={state(i)} aria-current={i === at ? "step" : undefined}>
            {s.label}
          </li>
        ))}
      </ol>
    </nav>
  );
}
