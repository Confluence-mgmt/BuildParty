import { useState, type ReactNode } from "react";
import type { Phase } from "@buildparty/protocol";
import { SEAT_COLOURS, SEAT_COLOUR_NAMES } from "../../lib/seatColour";
import { PartyShell, type ShellTab } from "../../shell/PartyShell";
import { useLayout } from "../../shell/useLayout";
import {
  BottomTabs,
  ChangesChip,
  GameTile,
  LaneCard,
  PhaseBar,
  PrimaryAction,
  ReadyCheck,
  RoomCode,
  SavePointTimeline,
  Seat,
  Sheet,
  StickyCard,
  Toast,
  VoteSession,
} from ".";
import "./gallery.css";

// UI-1: /dev/ui shows every primitive with its props; /dev/ui/shell shows the
// Party Room shell with sample content (add ?play=1 for the Play layout).
// Screenshots: tests/e2e/ui.spec.ts at 390x844 and 1440x900.

function Story({ name, props, children }: { name: string; props: string; children: ReactNode }) {
  return (
    <section className="story" data-testid={`story-${name}`} aria-labelledby={`story-${name}`}>
      <h2 id={`story-${name}`} className="story-name">
        {name}
      </h2>
      <p className="story-props">{props}</p>
      <div className="story-body">{children}</div>
    </section>
  );
}

const FRIENDS = ["Ana", "Ben", "Cy", "Dee", "Eli", "Fay"];

export function DevUiPage() {
  const [phase, setPhase] = useState<Phase>("realize");
  const [tab, setTab] = useState<"buddy" | "stage" | "party">("stage");
  const [sheet, setSheet] = useState(false);
  const [done, setDone] = useState(false);
  return (
    <main className="page dev-ui" aria-label="Design system">
      <h1>BuildParty design system</h1>
      <p className="lead">
        Every shared primitive in <code>components/ui/</code>, with its props. Docs: <code>docs/ui/design-system.md</code>. The shell: <a href="/dev/ui/shell">/dev/ui/shell</a>.
      </p>

      <Story name="Tokens" props="styles.css :root: colours, seat colours p1 to p6, Fredoka display and Inter UI, type scale, radii, motion">
        <div className="swatches">
          {["bg", "surface", "raised", "line", "ink", "muted", "brand", "brand-fill", "ready", "warn", "stop"].map((t) => (
            <span key={t} className="swatch" style={{ background: `var(--${t})` }}>
              <span className="swatch-name">--{t}</span>
            </span>
          ))}
        </div>
        <div className="swatches">
          {SEAT_COLOURS.map((c, i) => (
            <span key={c} className="swatch seat-swatch" style={{ background: `var(--p${i + 1})` }}>
              <span className="swatch-name">
                --p{i + 1} {SEAT_COLOUR_NAMES[i]}
              </span>
            </span>
          ))}
        </div>
        <div className="type-scale">
          {[64, 48, 34, 26, 20].map((s) => (
            <span key={s} className="display" style={{ fontSize: s }}>
              Party {s}
            </span>
          ))}
          {[17, 15, 13].map((s) => (
            <span key={s} style={{ fontSize: s }}>
              Inter {s}: Tell your buddy your game idea.
            </span>
          ))}
        </div>
      </Story>

      <Story name="PhaseBar" props="phase: lobby | ideate | realize | implement | play; variant?: bar | stepper (phone)">
        <div className="row">
          {(["lobby", "ideate", "realize", "implement", "play"] as Phase[]).map((p) => (
            <button key={p} type="button" className="secondary" aria-pressed={phase === p} onClick={() => setPhase(p)}>
              {p}
            </button>
          ))}
        </div>
        <PhaseBar phase={phase} />
        <PhaseBar phase={phase} variant="stepper" />
      </Story>

      <Story name="Seat" props="name, index (seat 0-5 picks the colour), status?, host?, you?, online?, compact?">
        <div className="seat-list">
          {FRIENDS.map((n, i) => (
            <Seat key={n} name={n} index={i} status={i === 0 ? "Pip is merging 2 pitches…" : `with ${["Pip", "Bolt", "Moss", "Zip", "Echo", "Rue"][i]}`} host={i === 0} you={i === 1} online={i !== 4} />
          ))}
        </div>
        <div className="row">
          {FRIENDS.map((n, i) => (
            <Seat key={n} name={n} index={i} compact online={i !== 4} />
          ))}
        </div>
      </Story>

      <Story name="RoomCode" props="code (display only; UI-2 wires joining), hint?">
        <RoomCode code="MOSS" />
      </Story>

      <Story name="PrimaryAction" props="button props + sticky? (phone: full width above the tabs). 56 px pill">
        <div className="row">
          <PrimaryAction>Lock it in</PrimaryAction>
          <PrimaryAction disabled>Everyone's in, start</PrimaryAction>
        </div>
        <div className="story-phone">
          <PrimaryAction sticky>Lock it in</PrimaryAction>
        </div>
      </Story>

      <Story name="StickyCard" props="title, body?, author?, seatIndex?, kind?, agentLine?, children (votes, actions)">
        <div className="sticky-grid">
          <StickyCard title="Glow garden" body="Grow glowing mushrooms at night and trade spores with friends." author="Ana" seatIndex={0} kind="Pitch" agentLine="Pip is merging 2 pitches…" />
          <StickyCard title="Robot swarm" body="Hold off waves of tiny robots in a top-down arena." author="Ben" seatIndex={1} kind="Pitch">
            <button type="button" className="secondary">
              ▲ Vote
            </button>
          </StickyCard>
          <StickyCard title="Glow bots" body="Grow a glowing garden by day, guard it by night." author="Director" kind="Merged pitch" />
        </div>
        <p className="hint">Light board canvas (optional): wrap the canvas in .canvas-light.</p>
        <div className="canvas-light story-canvas">
          <div className="sticky-grid">
            <StickyCard title="Glow garden" body="Paper feel for the Board." author="Ana" seatIndex={0} kind="Pitch" />
            <StickyCard title="Robot swarm" body="Same card, light canvas." author="Cy" seatIndex={2} kind="Pitch" />
          </div>
        </div>
      </Story>

      <Story name="LaneCard" props="title, owner, seatIndex?, status: queued | building | testing | ready, detail?, progress? (0-1), changes?, onOpenChanges?">
        <div className="lane-grid">
          <LaneCard title="UI and sound" owner="Cy" seatIndex={2} status="queued" detail="Waiting for World" />
          <LaneCard title="Robots" owner="Ben" seatIndex={1} status="building" detail="Adding patrols" progress={0.4} changes={2} />
          <LaneCard title="World" owner="Ana" seatIndex={0} status="testing" detail="Playtest bot is playing" progress={0.85} changes={3} />
          <LaneCard title="Spore market" owner="Dee" seatIndex={3} status="ready" detail="Playtest bot passed ✓" progress={1} changes={5} />
        </div>
      </Story>

      <Story name="ChangesChip" props="count, onOpen?">
        <div className="row">
          <ChangesChip count={1} />
          <ChangesChip count={3} />
        </div>
      </Story>

      <Story name="Toast" props="children, seatIndex?, tone?: info | ready | stop, action?, onDismiss?, floating? (default true)">
        <div className="toast-stack">
          <Toast floating={false} seatIndex={0} action={{ label: "Undo", onClick: () => {} }}>
            Ana's buddy made jumps higher · v4
          </Toast>
          <Toast floating={false} tone="ready" onDismiss={() => {}}>
            Live update in 1.2 s: slower critters.
          </Toast>
          <Toast floating={false} tone="stop" onDismiss={() => {}}>
            The update could not go live. The world is back on v3.
          </Toast>
        </div>
      </Story>

      <Story name="BottomTabs" props="label, tabs [{key, label, icon?, badge?}], value, onChange, panelId. data-testid=tab-<key>">
        <div className="story-phone">
          <BottomTabs
            label="Example tabs"
            panelId="story-tabs"
            value={tab}
            onChange={setTab}
            tabs={[
              { key: "buddy", label: "Buddy", badge: 2 },
              { key: "stage", label: "Stage" },
              { key: "party", label: "Party" },
            ]}
          />
          <div id="story-tabs" role="tabpanel" aria-labelledby={`story-tabs-tab-${tab}`} className="story-tabpanel">
            {tab} panel
          </div>
        </div>
      </Story>

      <Story name="Sheet" props="open, title, onClose, side?: bottom | left | right, testId?. Escape and the scrim close it">
        <button type="button" className="secondary" onClick={() => setSheet(true)}>
          Open a sheet
        </button>
        <Sheet open={sheet} title="Your buddy" onClose={() => setSheet(false)}>
          <p>Bottom sheet on a phone; drawers on a tablet.</p>
        </Sheet>
      </Story>

      <Story name="GameTile" props="title, href, cover?, makers? [{name, seatIndex}], loved? (%), friendsPlayed?">
        <div className="tile-grid">
          <GameTile title="Crate Doors" href="#crate-doors" makers={[{ name: "Ana", seatIndex: 0 }, { name: "Ben", seatIndex: 1 }]} loved={92} friendsPlayed={2} />
          <GameTile title="Moonlit" href="#moonlit" makers={[{ name: "Cy", seatIndex: 2 }]} loved={78} />
          <GameTile title="Spore Market" href="#spore-market" makers={[{ name: "Dee", seatIndex: 3 }, { name: "Eli", seatIndex: 4 }, { name: "Fay", seatIndex: 5 }]} friendsPlayed={1} />
        </div>
      </Story>

      <Story name="SavePointTimeline" props="points [{version, label, by, seatIndex?, ago}], current, onRewind? (visual; UI-5 wires rewind)">
        <SavePointTimeline
          current={4}
          onRewind={() => {}}
          points={[
            { version: 2, label: "Robots patrol", by: "Ben", seatIndex: 1, ago: "31 min ago" },
            { version: 3, label: "Jumps higher", by: "Ana", seatIndex: 0, ago: "8 min ago" },
            { version: 4, label: "Slower critters", by: "Cy", seatIndex: 2, ago: "just now" },
          ]}
        />
      </Story>

      <Story name="ReadyCheck" props="people [{name, seatIndex?, ready}] (visual shell; UI-4 adds behaviour)">
        <ReadyCheck
          people={[
            { name: "Ana", seatIndex: 0, ready: true },
            { name: "Ben", seatIndex: 1, ready: true },
            { name: "Cy", seatIndex: 2, ready: false },
            { name: "Dee", seatIndex: 3, ready: true },
          ]}
        />
      </Story>

      <Story name="VoteSession" props="pick, secondsLeft, done, total, mineDone?, onDone? (visual shell; UI-3 adds hidden votes and the timer)">
        <VoteSession pick={3} secondsLeft={90} done={done ? 4 : 3} total={4} mineDone={done} onDone={() => setDone(true)} />
      </Story>
    </main>
  );
}

/** /dev/ui/shell: the Party Room shell at the window's layout, with sample content. */
export function DevShellPage() {
  const layout = useLayout();
  const playing = new URLSearchParams(window.location.search).has("play");
  const [tab, setTab] = useState<ShellTab>("stage");
  const seats = (compact: boolean) =>
    FRIENDS.slice(0, 4).map((n, i) => <Seat key={n} name={n} index={i} compact={compact} host={i === 0} you={i === 1} status={["Pip is merging 2 pitches…", "Bolt is listening", "Moss is drawing styles", "Zip is idle"][i]} />);
  return (
    <PartyShell
      layout={layout}
      title="Ana's party"
      phase={playing ? "play" : "implement"}
      tab={tab}
      onTab={setTab}
      playing={playing}
      onExitPlay={() => (window.location.search = "")}
      seats={seats(false)}
      compactSeats={seats(true)}
      party={
        <section className="section">
          <RoomCode code="MOSS" />
        </section>
      }
      pinned={
        <p className="phase-banner-demo">Implement together: the studio is building the game, lane by lane.</p>
      }
      stage={
        playing ? (
          <div className="demo-game" role="img" aria-label="The game, full screen">
            <span className="display">Your game here</span>
          </div>
        ) : (
          <div className="lane-grid">
            <LaneCard title="World" owner="Ana" seatIndex={0} status="testing" detail="Playtest bot is playing" progress={0.85} changes={3} />
            <LaneCard title="Robots" owner="Ben" seatIndex={1} status="building" detail="Adding patrols" progress={0.4} changes={2} />
            <LaneCard title="UI and sound" owner="Cy" seatIndex={2} status="queued" detail="Waiting for World" />
            <LaneCard title="Spore market" owner="Dee" seatIndex={3} status="ready" detail="Playtest bot passed ✓" progress={1} changes={5} />
          </div>
        )
      }
      buddyTitle="Chat with Bolt"
      buddy={
        <div className="demo-chat">
          <p className="msg">Ben, your Robots lane is building. Want patrols to speed up at night?</p>
          <div className="row">
            <button type="button" className="secondary">
              Yes
            </button>
            <button type="button" className="secondary">
              Keep them slow
            </button>
          </div>
        </div>
      }
      primaryAction={{ label: "Play the build", onClick: () => (window.location.search = "?play=1") }}
    />
  );
}
