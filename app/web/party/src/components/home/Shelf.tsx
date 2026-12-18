import { useId } from "react";
import { GameTile } from "../ui";
import type { GameCard } from "../../net/gallery";
import { toTile } from "./tiles";

/** UI-6: a titled row of GameTiles that scrolls sideways on its own (the page never does). */
export function Shelf({ title, games, testId, more }: { title: string; games: GameCard[]; testId?: string; more?: React.ReactNode }) {
  const id = useId();
  return (
    <section className="shelf" aria-labelledby={id} data-testid={testId}>
      <div className="shelf-head">
        <h2 id={id}>{title}</h2>
        {more}
      </div>
      <ul className="shelf-row" aria-label={title}>
        {games.map((g) => (
          <li key={g.slug}>
            <GameTile {...toTile(g)} />
          </li>
        ))}
      </ul>
    </section>
  );
}
