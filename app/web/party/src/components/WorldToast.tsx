import { useEffect, useState } from "react";
import type { WorldReload } from "@buildparty/protocol";

/** Plain words for one hot-reload event (T-20b). */
export function reloadText(r: WorldReload): string {
  const by = r.who ? ` (asked by ${r.who})` : "";
  switch (r.event) {
    case "world.reloading":
      return r.path === "restart" ? `World updating: ${r.what}${by}. Players come back in a moment…` : `Updating the world live: ${r.what}${by}…`;
    case "world.reloaded":
      return `${r.path === "restart" ? "World restarted on the new version" : "Live update"} in ${(r.ms / 1000).toFixed(1)} s: ${r.what}.${r.lagging ? ` ${r.lagging} catching up.` : ""}`;
    case "world.reload_failed":
      return `The update ${r.what} could not go live: ${r.reason}. The world is back on ${r.rollbackVersion}; the task goes back to the queue.`;
  }
}

const AUTO_HIDE_MS = 6000;

/**
 * T-20b: a short toast for world.reloading / world.reloaded /
 * world.reload_failed. A done update hides itself; a failure stays until
 * dismissed.
 */
export function WorldToast({ reload }: { reload?: WorldReload & { id: number } }) {
  const [hidden, setHidden] = useState<number>();
  useEffect(() => {
    if (!reload || reload.event !== "world.reloaded") return;
    const t = setTimeout(() => setHidden(reload.id), AUTO_HIDE_MS);
    return () => clearTimeout(t);
  }, [reload]);
  if (!reload || hidden === reload.id) return null;
  const failed = reload.event === "world.reload_failed";
  return (
    <div className={`world-toast ${failed ? "world-toast-failed" : reload.event === "world.reloading" ? "world-toast-busy" : "world-toast-done"}`} role={failed ? "alert" : "status"} aria-live="polite">
      <span>{reloadText(reload)}</span>
      {reload.event !== "world.reloading" && (
        <button type="button" className="secondary" aria-label="Dismiss" onClick={() => setHidden(reload.id)}>
          ×
        </button>
      )}
    </div>
  );
}
