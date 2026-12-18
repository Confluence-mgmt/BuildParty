import { initial, seatStyle } from "./seatStyle";

export interface GameTileProps {
  title: string;
  href: string;
  /** 16:9 cover image; a lettered gradient without one. */
  cover?: string;
  makers?: { name: string; seatIndex?: number }[];
  /** Percent of players who loved it. */
  loved?: number;
  friendsPlayed?: number;
}

/** UI-1: a game in a shelf: 16:9 art, title, makers, social proof (spec 4.10). UI-6 uses it in the gallery. */
export function GameTile({ title, href, cover, makers = [], loved, friendsPlayed }: GameTileProps) {
  return (
    <a className="game-tile" href={href}>
      <span className="game-tile-art" aria-hidden="true">
        {cover ? <img src={cover} alt="" loading="lazy" /> : <span className="game-tile-letter">{initial(title)}</span>}
        <span className="game-tile-play">Play</span>
      </span>
      <span className="game-tile-title">{title}</span>
      {makers.length > 0 && (
        <span className="game-tile-makers">
          <span className="avatar-stack" aria-hidden="true">
            {makers.slice(0, 4).map((m, i) => (
              <span key={i} className="seat-avatar small" style={seatStyle(m.seatIndex)}>
                {initial(m.name)}
              </span>
            ))}
          </span>
          by {makers.map((m) => m.name).join(", ")}
        </span>
      )}
      {(loved !== undefined || !!friendsPlayed) && (
        <span className="game-tile-proof">
          {loved !== undefined && <span>{loved}% loved</span>}
          {!!friendsPlayed && <span>{friendsPlayed} {friendsPlayed === 1 ? "friend" : "friends"} played</span>}
        </span>
      )}
    </a>
  );
}
