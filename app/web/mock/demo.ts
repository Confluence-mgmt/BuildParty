/**
 * Demo Board content built only with packages/board actions, so it is always
 * a state the real party server could reach. Used by the mock server's seed
 * endpoint (screenshots) and by the component tests.
 */
import {
  addCard,
  approvePlan,
  claimLane,
  createBoard,
  join,
  mergeCards,
  proposeTasks,
  pushStatus,
  setTaskStatus,
  startPhase,
  vote,
  type ActionResult,
  type BoardState,
} from "@buildparty/board";

export function must(r: ActionResult): BoardState {
  if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  return r.state;
}

/** A fresh party: host only, in the lobby. */
export function hostOnly(partyId = "p1", hostId = "m1", hostName = "Mike"): BoardState {
  return must(createBoard({ partyId, host: { id: hostId, name: hostName, buddy: { name: "Pip" } }, budgetUsd: 20 }));
}

/** Adds the demo content (two friends, pitches, a merge, lanes, tasks, status) to a party. */
export function seedDemo(state: BoardState, opts: { withFriends?: boolean } = {}): BoardState {
  let s = state;
  const host = s.party.hostId;
  if (opts.withFriends !== false) {
    // Two friends by name; people already in the party count (a live Ana stays the only Ana).
    for (const [id, name, buddy] of [["ana", "Ana", "Moss"], ["raj", "Raj", "Bolt"]] as const) {
      if (!s.members.some((m) => m.id === id || m.name === name)) s = must(join(s, { id, name, buddy: { name: buddy } }));
    }
  }
  const friends = s.members.filter((m) => m.id !== host).map((m) => m.id);
  const f1 = friends[0] ?? host;
  const f2 = friends[1] ?? host;
  if (s.party.phase === "lobby") s = must(startPhase(s, { actorId: host, phase: "ideate" }));
  s = must(
    addCard(s, {
      id: "glow",
      authorId: f1,
      kind: "pitch",
      title: "Glow garden",
      oneLine: "Grow glowing mushrooms at night and trade spores with friends.",
      links: [
        { kind: "game", value: "Stardew Valley" },
        { kind: "image", value: "https://example.com/night-palette.png" },
      ],
    }),
  );
  s = must(
    addCard(s, {
      id: "robots",
      authorId: f2,
      kind: "pitch",
      title: "Robot swarm",
      oneLine: "Hold off waves of tiny robots in a top-down arena.",
      links: [{ kind: "game", value: "Vampire Survivors" }],
    }),
  );
  s = must(
    addCard(s, {
      id: "nofight",
      authorId: host,
      kind: "objection",
      title: "No combat please",
      oneLine: "My little brother plays too; keep it gentle.",
    }),
  );
  s = must(
    mergeCards(s, {
      id: "glowbots",
      authorId: "director",
      cardIds: ["glow", "robots"],
      title: "Glow bots",
      oneLine: "Grow a glowing garden by day, guard it from curious robots by night.",
    }),
  );
  s = must(vote(s, { memberId: host, cardId: "glowbots", value: 1 }));
  s = must(vote(s, { memberId: f1, cardId: "glowbots", value: 1 }));
  s = must(vote(s, { memberId: f2, cardId: "glow", value: -1 }));
  s = must(startPhase(s, { actorId: host, phase: "realize" }));
  s = must(
    proposeTasks(s, {
      lanes: [
        { id: "world", name: "World" },
        { id: "robots-lane", name: "Robots" },
        { id: "ui", name: "UI and sound" },
      ],
      tasks: [
        { id: "t1", laneId: "world", title: "Garden tilemap", acceptance: ["16x16 tiles"], agent: "worker" },
        { id: "t2", laneId: "world", title: "Day and night cycle", acceptance: ["2 minute day"], agent: "worker" },
        { id: "t3", laneId: "robots-lane", title: "Robot wander AI", acceptance: ["robots avoid water"], agent: "worker" },
        { id: "t4", laneId: "ui", title: "Spore counter", acceptance: ["shows count"], agent: "art-director" },
      ],
    }),
  );
  s = must(claimLane(s, { memberId: f1, laneId: "world" }));
  s = must(approvePlan(s, { actorId: host }));
  s = must(setTaskStatus(s, { taskId: "t1", status: "doing" }));
  s = must(setTaskStatus(s, { taskId: "t1", status: "review", gate: { build: "pass", playtest: "pass", reviewer: "pending" } }));
  s = must(setTaskStatus(s, { taskId: "t3", status: "doing" }));
  s = must(setTaskStatus(s, { taskId: "t3", status: "failed", gate: { build: "pass", playtest: "fail", reviewer: "pending" } }));
  s = must(pushStatus(s, { agent: "Director", text: "Merged two pitches into Glow bots", pct: 100 }));
  s = must(pushStatus(s, { agent: "worker-1", text: "Painting the garden tiles", pct: 60 }));
  s = must(pushStatus(s, { agent: "Reviewer", text: "Checking the tilemap against the style bible", pct: 30 }));
  return s;
}
