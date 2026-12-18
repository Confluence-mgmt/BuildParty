export interface RoomCodeProps {
  /** The short code friends say out loud (e.g. MOSS). Display only: UI-2 wires join by code. */
  code: string;
  /** Optional caption under the code. */
  hint?: string;
}

/** UI-1: the room code at 64 px in the display font, readable over voice chat (spec 4.2). */
export function RoomCode({ code, hint = "Room code" }: RoomCodeProps) {
  const upper = code.toUpperCase();
  return (
    <div className="room-code">
      <span className="room-code-hint">{hint}</span>
      <span className="room-code-value" data-testid="room-code" aria-label={`Room code ${upper.split("").join(" ")}`}>
        {upper}
      </span>
    </div>
  );
}
