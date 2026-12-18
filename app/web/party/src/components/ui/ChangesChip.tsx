export interface ChangesChipProps {
  count: number;
  /** Opens the plain-language list (UI-4). */
  onOpen?: () => void;
}

/** UI-1: "3 things changed", tap for the list (Claude Code's Changes chip, spec 4.7). */
export function ChangesChip({ count, onOpen }: ChangesChipProps) {
  return (
    <button type="button" className="changes-chip" onClick={onOpen}>
      {count} {count === 1 ? "thing" : "things"} changed
    </button>
  );
}
