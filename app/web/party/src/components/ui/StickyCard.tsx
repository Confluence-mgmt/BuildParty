import type { ReactNode } from "react";
import { seatStyle } from "./seatStyle";

export interface StickyCardProps {
  title: string;
  body?: string;
  /** Who posted it (a friend, or "Director"). */
  author?: string;
  /** Poster's seat; undefined for an agent's card. */
  seatIndex?: number;
  /** Small label above the title ("Pitch", "Worry"). */
  kind?: string;
  /** A buddy at work on this card: "Pip is merging 2 pitches…". */
  agentLine?: string;
  /** Votes, actions. */
  children?: ReactNode;
}

/** UI-1: an idea on the Board as an object, in the poster's colour (spec 4.4). Visual: UI-3 adds behaviour. */
export function StickyCard({ title, body, author, seatIndex, kind, agentLine, children }: StickyCardProps) {
  return (
    <article className="sticky-card" aria-label={title} style={seatStyle(seatIndex)}>
      <header>
        {kind && <span className="sticky-kind">{kind}</span>}
        {author && <span className="sticky-author">{author}</span>}
      </header>
      <h3>{title}</h3>
      {body && <p>{body}</p>}
      {agentLine && <p className="sticky-agent">{agentLine}</p>}
      {children && <footer>{children}</footer>}
    </article>
  );
}
