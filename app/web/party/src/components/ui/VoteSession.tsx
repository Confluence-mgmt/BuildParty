export interface VoteSessionProps {
  /** Votes each friend has. */
  pick: number;
  secondsLeft: number;
  /** Friends who tapped I'm done, of total. */
  done: number;
  total: number;
  /** This friend tapped I'm done. */
  mineDone?: boolean;
  onDone?: () => void;
}

export function clock(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

/** UI-1: the vote bar: "Pick your 3 · 01:30 · 3 of 4 done · I'm done" (visual shell; UI-3 adds hidden votes and the timer). */
export function VoteSession({ pick, secondsLeft, done, total, mineDone, onDone }: VoteSessionProps) {
  return (
    <div className="vote-session" role="group" aria-label="Vote">
      <span className="vote-pick">Pick your {pick}</span>
      <span className="vote-timer display" role="timer" aria-label={`${clock(secondsLeft)} left`}>
        {clock(secondsLeft)}
      </span>
      <span className="vote-done">
        {done} of {total} done
      </span>
      <button type="button" onClick={onDone} disabled={mineDone} aria-pressed={mineDone}>
        I'm done
      </button>
    </div>
  );
}
