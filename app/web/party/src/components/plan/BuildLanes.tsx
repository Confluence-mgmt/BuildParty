import { useId, useState } from "react";
import type { BoardState, Session } from "@buildparty/protocol";
import { LaneCard, Sheet } from "../ui";
import { playHref } from "../PlaytestPanel";
import { COLUMNS, laneViews, type LaneView } from "./lanes";
import { isRobloxSession } from "../../lib/roblox";
import "./plan.css";

/** T-47's optional demo frames on a task (Task.evidence.frames), read without depending on its schema. */
function framesOf(lane: LaneView): string[] {
  const out: string[] = [];
  for (const t of lane.tasks) {
    const ev = (t as { evidence?: { frames?: unknown } }).evidence;
    if (Array.isArray(ev?.frames)) for (const f of ev.frames) if (typeof f === "string" && /^(https:\/\/|\/)/.test(f)) out.push(f.startsWith("/") ? playHref(f) : f);
  }
  return out.slice(0, 6);
}

/** The live preview: the latest build while lanes land, or a placeholder until there is one. */
function Preview({ session }: { session?: Session }) {
  const url = session?.build?.playUrl;
  // T-38: a Roblox game has no web build to preview: it opens in Roblox Studio.
  if (isRobloxSession(session)) {
    return (
      <div className="build-preview" data-testid="build-preview">
        <h3 className="visually-hidden">Live preview</h3>
        <p className="build-preview-empty">Roblox games open in Roblox Studio: download the .rbxl once it's built.</p>
      </div>
    );
  }
  return (
    <div className="build-preview" data-testid="build-preview">
      <h3 className="visually-hidden">Live preview</h3>
      {url ? (
        <iframe src={playHref(url)} title="Live preview of the game" allow="fullscreen; gamepad" sandbox="allow-scripts allow-pointer-lock" />
      ) : (
        <p className="build-preview-empty">The game fills in here as lanes land.</p>
      )}
    </div>
  );
}

/**
 * UI-4 build view (spec 4.7): Queued, Building, Testing and Ready columns of
 * lane cards (owner colour, a one-line status, a mini progress bar and a
 * ChangesChip with a plain-language list), and the live preview at 40% on
 * desktop, a tab on a phone. It renders the lane state T-47 and the harness
 * write on the Board; it never changes it.
 */
export function BuildLanes({ board, session }: { board: BoardState; session?: Session }) {
  const id = useId();
  const [open, setOpen] = useState<string>();
  const [tab, setTab] = useState<"lanes" | "preview">("lanes");
  const [unfolded, setUnfolded] = useState(false);
  const lanes = laneViews(board);
  if (!lanes.length) return null;
  const opened = lanes.find((l) => l.id === open);
  const ready = lanes.filter((l) => l.column === "ready").length;
  // UI-10: once the game is built and every lane is Ready, the lanes fold to one line (the game is the Stage now).
  const done = session?.stage === "built" && ready === lanes.length;
  const head = (
    <div className="build-fold-row">
      <p className="hint build-count" aria-live="polite">
        {ready} of {lanes.length} lanes ready
      </p>
      {done && (
        <button type="button" className="link build-fold" aria-expanded={unfolded} data-testid="build-lanes-toggle" onClick={() => setUnfolded(!unfolded)}>
          {unfolded ? "Hide lanes" : "Show lanes"}
        </button>
      )}
    </div>
  );
  if (done && !unfolded)
    return (
      <section className="section build-view is-folded" aria-labelledby={id} data-testid="build-lanes">
        <h2 id={id} className="visually-hidden">
          Built
        </h2>
        {head}
      </section>
    );
  return (
    <section className={`section build-view show-${tab}`} aria-labelledby={id} data-testid="build-lanes">
      <h2 id={id}>{done ? "Built" : "Building"}</h2>
      {head}
      <div className="build-tabs" role="tablist" aria-label="Build view">
        <button type="button" role="tab" aria-selected={tab === "lanes"} data-testid="build-tab-lanes" onClick={() => setTab("lanes")}>
          Lanes
        </button>
        <button type="button" role="tab" aria-selected={tab === "preview"} data-testid="build-tab-preview" onClick={() => setTab("preview")}>
          Preview
        </button>
      </div>
      <div className="build-split">
        <div className="build-board" data-testid="build-board">
          {COLUMNS.map((c) => {
            const here = lanes.filter((l) => l.column === c.id);
            return (
              <div key={c.id} className={`build-col build-col-${c.id}`} role="group" aria-label={`${c.label}: ${here.length}`} data-testid={`col-${c.id}`}>
                <h3 className="build-col-head">
                  {c.label} <span className="build-col-count">{here.length}</span>
                </h3>
                <ul>
                  {here.map((l) => (
                    <li key={l.id} data-testid="lane-card" data-lane-id={l.id} data-column={l.column}>
                      <LaneCard
                        title={l.name}
                        owner={l.owner}
                        open={l.open}
                        seatIndex={l.seatIndex}
                        status={l.column}
                        detail={l.detail}
                        progress={l.progress}
                        changes={l.changes.length}
                        onOpenChanges={() => setOpen(l.id)}
                      />
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </div>
        <Preview session={session} />
      </div>
      <Sheet open={!!opened} title={opened ? `What changed in ${opened.name}` : ""} onClose={() => setOpen(undefined)} testId="changes-sheet">
        {opened && (
          <>
            <ul className="changes-list">
              {opened.changes.map((c, i) => (
                <li key={i}>{c}</li>
              ))}
            </ul>
            {opened.playtestPassed && <p className="changes-pass">Playtest bot passed ✓</p>}
            {framesOf(opened).length > 0 && (
              <div className="changes-frames">
                {framesOf(opened).map((f) => (
                  <img key={f} src={f} alt={`A frame from ${opened.name}'s demo`} loading="lazy" />
                ))}
              </div>
            )}
          </>
        )}
      </Sheet>
    </section>
  );
}
