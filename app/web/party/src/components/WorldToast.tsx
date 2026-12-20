import { useEffect, useState } from "react";
import type { BoardState, WorldReload } from "@buildparty/protocol";
import { Toast } from "./ui";

/** Plain words for one hot-reload event (T-20b; UI-5: "Ana's buddy: jumps higher · v1+1"). */
export function reloadText(r: WorldReload): string {
  const by = r.who ? ` (asked by ${r.who})` : "";
  switch (r.event) {
    case "world.reloading":
      return r.path === "restart" ? `World updating: ${r.what}${by}. Players come back in a moment…` : `Updating the world live: ${r.what}${by}…`;
    case "world.reloaded": {
      const secs = `${(r.ms / 1000).toFixed(1)} s`;
      const lag = r.lagging ? ` ${r.lagging} catching up.` : "";
      // UI-5: who asked and what changed, in their words, when the change carries its task.
      if (r.who && r.task) return `${r.who}'s buddy: ${r.task} · ${r.version} · live in ${secs}.${lag}`;
      return `${r.path === "restart" ? "World restarted on the new version" : "Live update"} in ${secs}: ${r.what}.${lag}`;
    }
    case "world.reload_failed":
      return `The update ${r.what} could not go live: ${r.reason}. The world is back on ${r.rollbackVersion}; the task goes back to the queue.`;
  }
}

/** UI-5: a done update shows for 4 s (spec row 9). */
export const AUTO_HIDE_MS = 4000;

export interface WorldToastProps {
  reload?: WorldReload & { id: number };
  /** For the requester's colour (by name, as the reload carries it). */
  board?: BoardState;
  /** Undo (UI-5): shown on a done update when the host can rewind to the save point before it. */
  onUndo?: () => void;
  /** UI-9: whether the person is in the world; leaving it clears the toast (it would sit over the Stage's sheets). */
  playing?: boolean;
}

/**
 * T-20b, restyled on UI-1's Toast in UI-5: a short toast for
 * world.reloading / world.reloaded / world.reload_failed in the requester's
 * colour. A done update hides itself after 4 s; a failure stays until
 * dismissed.
 */
export function WorldToast({ reload, board, onUndo, playing }: WorldToastProps) {
  const [hidden, setHidden] = useState<number>();
  const [wasPlaying, setWasPlaying] = useState(playing);
  if (wasPlaying !== playing) {
    setWasPlaying(playing);
    if (wasPlaying && !playing && reload) setHidden(reload.id);
  }
  useEffect(() => {
    if (!reload || reload.event !== "world.reloaded") return;
    const t = setTimeout(() => setHidden(reload.id), AUTO_HIDE_MS);
    return () => clearTimeout(t);
  }, [reload]);
  if (!reload || hidden === reload.id) return null;
  const failed = reload.event === "world.reload_failed";
  const done = reload.event === "world.reloaded";
  const seat = board && reload.who ? board.members.findIndex((m) => m.name === reload.who) : -1;
  return (
    <div className="world-toast-wrap" data-testid="world-toast" data-event={reload.event}>
      <Toast
        seatIndex={seat >= 0 ? seat : undefined}
        tone={failed ? "stop" : "info"}
        action={
          done && onUndo
            ? {
                label: "Undo",
                onClick: () => {
                  setHidden(reload.id);
                  onUndo();
                },
              }
            : undefined
        }
        onDismiss={reload.event !== "world.reloading" ? () => setHidden(reload.id) : undefined}
      >
        {reloadText(reload)}
      </Toast>
    </div>
  );
}
