/**
 * T-24d acceptance with real headless Godot: a game server derives who a
 * player is from their signed world ticket, never from the client.
 *
 * The server runs as the party server's game host starts it (env
 * BP_WORLD_KEY, --party=<id>); clients join as the party's /play link does
 * (?ticket=... in the URL; the client also sends it in the auth message).
 * Each client still passes the old member flags (--member=, ?member=) naming
 * the OTHER friend: the server must ignore them.
 *
 * - mp-smoke: a forged, an expired, another party's, a play-link ("build")
 *   ticket and the party token alone are each refused before anything spawns.
 * - Each of the 3 kits and mp-smoke: two friends both called "Sam" with
 *   different tickets keep separate saves; one who comes back claiming the
 *   other's id gets their own save, and the other's save is left alone.
 * - Same member, second connection: the old peer is dropped and the member's
 *   state carries over to the new one (platformer and mp-smoke).
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decodeNative } from "../../src/save.ts";
import { WorldStore } from "../../src/store.ts";
import type { WorldSession } from "../../src/session.ts";
import { exited, freePort, gameCopy, killAll, removeGame, run, skip, ticketing, waitFor, waitPort, type Running } from "./helpers.ts";

type State = Record<string, any>;

interface GameSpec {
  /** Folder under games/. */
  dir: string;
  slug: string;
  /** Hold-mode client args: walk `dir` for `secs` (0 = stand still), keep writing state.json. */
  hold: (dir: string, secs: number) => string[];
  walk: string;
  /** The member's saved entry in a WorldState (players for kits, places for mp-smoke). */
  saved: (st: State, member: string) => unknown;
  /** member -> what a client sees of them (position for comparing to the save). */
  seen: (view: State) => Record<string, number[]>;
  /** Which member this client's own hero is, as the client sees it. */
  me: (view: State) => string | undefined;
  /** Position inside a saved entry. */
  pos: (entry: any) => number[];
  drift: number;
  /** How far apart a walker and a stander surely are (pixels; metres in 3D). */
  apart: number;
}

const kit = (name: string, walk: string, drift: number, apart = 20): GameSpec => ({
  dir: `_kits/${name}`,
  slug: `mp-${name}`,
  hold: (d, s) => [`--ci-hold=${d}`, `--ci-hold-s=${s}`],
  walk,
  saved: (st, m) => st.players?.[m],
  seen: (v) => Object.fromEntries(Object.entries((v.world?.players ?? {}) as State).map(([m, e]) => [m, e.pos as number[]])),
  me: (v) => v.members?.[String(v.me)],
  pos: (e) => e.pos,
  drift,
  apart,
});

const GAMES: GameSpec[] = [
  {
    dir: "mp-smoke",
    slug: "mp-smoke",
    hold: (d, s) => ["--ci-hold", `--ci-dir=${d}`, `--ci-hold-s=${s}`],
    // T-97: down, not right. Both Sams spawn on one row 240 px apart (SPAWN_X 200 and 440), so a
    // walk to the right could end on the other's spot when a busy server cut it short; down only
    // ever moves away from the stander, so "apart" in any save stays apart.
    walk: "down",
    saved: (st, m) => st.places?.[m],
    seen: (v) => {
      const s = v.state ?? {};
      return Object.fromEntries(Object.entries((s.members ?? {}) as Record<string, string>).map(([peer, m]) => [m, s.positions[peer] as number[]]));
    },
    me: (v) => v.state?.members?.[String(v.state?.me)],
    pos: (e) => e,
    drift: 1,
    apart: 20,
  },
  kit("platformer", "right", 4),
  // The arena plays by itself (spawns, saws, knockback): heroes frozen from spawn after the first run.
  kit("arena", "right", 40),
  kit("open-world", "up", 1.5, 3),
];

function dist(a: number[], b: number[]): number {
  return Math.hypot(...a.map((x, i) => x - (b[i] ?? 0)));
}

/** T-97: a position that has not moved for a second (the walk is over and the server saw it). */
async function still(pos: () => number[] | undefined, timeout = 30000): Promise<number[]> {
  const end = Date.now() + timeout;
  let last: number[] | undefined;
  let since = Date.now();
  for (;;) {
    const p = pos();
    if (!p || !last || dist(p, last) > 0.01) {
      last = p;
      since = Date.now();
    } else if (Date.now() - since >= 1000) return p;
    if (Date.now() > end) throw new Error(`still moving after ${timeout} ms (last ${JSON.stringify(last)})`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

for (const g of GAMES) {
  describe(`world tickets decide who plays in ${g.slug} (real game server)`, { skip }, () => {
    let game = "";
    let data = "";
    let store: WorldStore;
    const t = ticketing();

    before(() => {
      game = gameCopy(g.dir);
      data = mkdtempSync(join(tmpdir(), `bp-identity-${g.slug}-`));
      store = new WorldStore({ dataDir: data });
    });
    after(() => {
      store?.close();
      if (game) removeGame(game);
      if (data) rmSync(data, { recursive: true, force: true });
    });

    async function server(s: WorldSession, extra: string[] = []) {
      const port = await freePort();
      const token = randomBytes(8).toString("hex");
      const srv = run(game, `server-${port}`, ["--server", `--port=${port}`, `--token=${token}`, `--party=${s.world.partyId}`, ...s.args(), ...extra], t.envFor(s.world.partyId));
      s.attach(srv.proc);
      await waitPort(port, 60000);
      return { srv, port, token };
    }

    let n = 0;
    /** A headless "Sam" with `ticket` who claims to be `claims` in every old way; walks for `secs`. */
    function sam(port: number, token: string, ticket: string, claims: string, secs: number) {
      const out = join(game, `view-${++n}`);
      const c = run(game, `client-${n}`, [
        `--url=ws://127.0.0.1:${port}/?ticket=${encodeURIComponent(ticket)}&member=${claims}`, `--token=${token}`,
        "--name=Sam", `--member=${claims}`, `--ci-out=${out}`, ...g.hold(g.walk, secs),
      ]);
      const view = () => {
        const f = join(out, "state.json");
        try {
          return existsSync(f) ? (JSON.parse(readFileSync(f, "utf8")) as State) : undefined;
        } catch {
          return undefined; // caught mid-write
        }
      };
      return { c, view };
    }

    function top(s: WorldSession): State | undefined {
      const t0 = store.saves(s.world.id)[0];
      return t0 ? (decodeNative(JSON.parse(store.readSave(t0.id)).state) as State) : undefined;
    }

    test("two Sams with different tickets keep separate saves; a client's claim to the other's id changes nothing", async () => {
      const party = `p-${g.slug}-sams`;
      const s1 = store.session(party, g.slug, { gameVersion: "b1", autosaveSeconds: 1, ingestEveryMs: 100 });
      const one = await server(s1);
      // Sam A walks; Sam B stands still. Each claims to be the other.
      const a = sam(one.port, one.token, t.ticket(party, "m-sam-a"), "m-sam-b", 1.5);
      const b = sam(one.port, one.token, t.ticket(party, "m-sam-b"), "m-sam-a", 0);
      let atLeave: State;
      try {
        for (const [who, c] of [["m-sam-a", a], ["m-sam-b", b]] as const) {
          await waitFor(`${who}'s client sees itself`, () => !!c.view() && !!g.me(c.view()!), 60000);
          assert.equal(g.me(c.view()!), who, "the server named the hero after the ticket, not the claim");
        }
        // Both in the save, apart: A walked away from where B stands.
        await waitFor("an autosave with both Sams apart", () => {
          const st = top(s1);
          const ea = st && g.saved(st, "m-sam-a");
          const eb = st && g.saved(st, "m-sam-b");
          // T-15d: clear by more than the drift a rejoin may add, so the check after it is sound.
          return !!ea && !!eb && dist(g.pos(ea), g.pos(eb)) > g.apart + g.drift;
        }, 60000);
        await killAll(a.c, b.c);
        await new Promise((r) => setTimeout(r, 2500)); // two more autosaves with both gone
        atLeave = top(s1)!;
        const keys = Object.keys((g.slug === "mp-smoke" ? atLeave.places : atLeave.players) ?? {}).sort();
        assert.deepEqual(keys, ["m-sam-a", "m-sam-b"], "saved under the tickets' members only");
        if (g.slug !== "mp-smoke") {
          assert.equal(atLeave.players["m-sam-a"].name, "Sam");
          assert.equal(atLeave.players["m-sam-b"].name, "Sam");
        }

        // Sam A comes back still claiming B: A gets A's save, B's stays B's.
        const a2 = sam(one.port, one.token, t.ticket(party, "m-sam-a"), "m-sam-b", 0);
        try {
          await waitFor("Sam A is back", () => !!a2.view() && !!g.seen(a2.view()!)["m-sam-a"] && g.me(a2.view()!) === "m-sam-a", 60000);
          const seen = g.seen(a2.view()!);
          const d = dist(seen["m-sam-a"]!, g.pos(g.saved(atLeave, "m-sam-a")));
          assert.ok(d <= g.drift, `Sam A is back where A left (${d.toFixed(1)} away)`);
          // A's own hero is not standing in B's saved place.
          assert.ok(dist(seen["m-sam-a"]!, g.pos(g.saved(atLeave, "m-sam-b"))) > g.apart, "Sam A did not get B's save");
          const before = (one.srv.log().match(/persist: saved/g) ?? []).length;
          await waitFor("two autosaves with A back", () => (one.srv.log().match(/persist: saved/g) ?? []).length >= before + 2, 20000);
          await new Promise((r) => setTimeout(r, 300)); // the session ingests every 100 ms
          const now = top(s1)!;
          assert.deepEqual(g.saved(now, "m-sam-b"), g.saved(atLeave, "m-sam-b"), "B's save is untouched while A plays");
        } finally {
          await killAll(a2.c);
        }
      } finally {
        await killAll(a.c, b.c, one.srv);
      }
    });

    if (g.slug === "mp-smoke" || g.slug === "mp-platformer") {
      test("same member, second connection: the old peer is dropped and the hero carries on", async () => {
        const party = `p-${g.slug}-twice`;
        const s = store.session(party, g.slug, { gameVersion: "b1", autosaveSeconds: 1, ingestEveryMs: 100 });
        const one = await server(s);
        const first = sam(one.port, one.token, t.ticket(party, "m-ana"), "m-ana", 1.5);
        let second: ReturnType<typeof sam> | undefined;
        try {
          await waitFor("Ana is in", () => !!first.view() && g.me(first.view()!) === "m-ana", 60000);
          // T-97: done walking (1.5 s) and standing still, by what the client sees, not a fixed sleep.
          const was = await still(() => {
            const v = first.view();
            return v && g.seen(v)["m-ana"];
          });
          // A new ticket for the same member (another tab, or the phone came back).
          second = sam(one.port, one.token, t.ticket(party, "m-ana"), "m-ana", 0);
          await waitFor("the server swapped the peers", () => /member m-ana joined again as peer \d+; peer \d+ dropped/.test(one.srv.log()), 60000);
          await waitFor("the new client sees its hero", () => !!second!.view() && g.me(second!.view()!) === "m-ana", 60000);
          // The client may write its first view before the old hero's despawn reaches it.
          const playersIn = (v: NonNullable<ReturnType<typeof first.view>>) => (g.slug === "mp-smoke" ? v.state.players : v.players);
          await waitFor("the new client sees one player", () => playersIn(second!.view()!) === 1, 10000).catch(() => undefined);
          const v = second.view()!;
          const seen = g.seen(v);
          assert.deepEqual(Object.keys(seen).filter((m) => m.startsWith("m-ana")), ["m-ana"], "one hero for Ana, no ~2");
          const d = dist(seen["m-ana"]!, was);
          assert.ok(d <= g.drift, `the hero carried on where it was (${d.toFixed(1)} away)`);
          assert.equal(playersIn(v), 1, "the old connection is gone");
          assert.doesNotMatch(one.srv.log(), /~2/, "no extra connection kept");
        } finally {
          await killAll(first.c, second?.c, one.srv);
        }
      });
    }

    if (g.slug === "mp-smoke") {
      test("forged, expired, other-party, play-link and token-only joins are refused before anything spawns", async () => {
        const party = "p-mp-smoke-gate";
        const s = store.session(party, g.slug, { gameVersion: "b1", autosaveSeconds: 30, ingestEveryMs: 100 });
        const one = await server(s);
        const cases: [string, string, string][] = [
          ["forged", `?ticket=${encodeURIComponent(t.forged(party, "m-ana"))}`, "bad-signature"],
          ["expired", `?ticket=${encodeURIComponent(t.ticket(party, "m-ana", -5))}`, "expired"],
          // T-26c: one server key for every party: the party check refuses another party's ticket.
          ["other party", `?ticket=${encodeURIComponent(t.ticket("p-someone-else", "m-ana"))}`, "wrong-party"],
          ["other party, this world's key", `?ticket=${encodeURIComponent(t.signedBy(party, "p-someone-else", "m-ana"))}`, "wrong-party"],
          // T-26b: a play-link ticket is signed with the ticket key, which a world never has.
          ["play link", `?ticket=${encodeURIComponent(t.ticket(party, "m-ana", 3600, "build"))}`, "bad-signature"],
          ["play link, this world's key", `?ticket=${encodeURIComponent(t.signedBy(party, party, "m-ana", "build"))}`, "not-a-world-ticket"],
          ["token only", "", "no ticket"],
        ];
        const clients: Running[] = [];
        try {
          for (const [name, query, reason] of cases) {
            const out = join(game, `reject-${name.replace(/ /g, "-")}`);
            const c = run(game, `reject-${name.replace(/ /g, "-")}`, [
              `--url=ws://127.0.0.1:${one.port}/${query}`, `--token=${one.token}`, "--member=m-ana", `--ci-out=${out}`, "--ci-expect-reject",
            ]);
            clients.push(c);
            await exited(c.proc);
            assert.equal(c.proc.exitCode, 0, `${name}: the client was refused cleanly\n${c.log()}`);
            const st = JSON.parse(readFileSync(join(out, "state.json"), "utf8")) as State;
            assert.equal(st.rejected, true, `${name}: rejected`);
            assert.match(one.srv.log(), new RegExp(`refused peer \\d+: ${reason}`), `${name}: refused for ${reason}`);
          }
          assert.doesNotMatch(one.srv.log(), /player \d+ joined/, "nobody spawned");
          // The same server lets a real ticket in.
          const ok = sam(one.port, one.token, t.ticket(party, "m-ana"), "m-ben", 0);
          clients.push(ok.c);
          await waitFor("a good ticket gets in", () => !!ok.view() && g.me(ok.view()!) === "m-ana", 60000);
          assert.match(one.srv.log(), /player \d+ joined/);
          assert.match(one.srv.log(), /world tickets for party p-mp-smoke-gate required/);
        } finally {
          await killAll(...clients, one.srv);
        }
      });
    }
  });
}
