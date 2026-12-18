/**
 * T-24b acceptance with real Godot on the three multiplayer kits
 * (games/_kits/<kit>), through the same WorldStore and WorldSession path the
 * game host uses (T-22, T-24). Per kit:
 * - kill -9 mid-session: two friends both named "Sam" (different member ids)
 *   walk and change the world (a coin or beacon taken, enemies spawned); the
 *   server dies with no warning; a new server loads the last autosave, which
 *   is at most one autosave interval old; both Sams reconnect and each sees
 *   their own hero restored and the same world;
 * - round trip: stop, restart, stop again: the same players and world;
 * - an old (state 1, players keyed by name) save is migrated on load.
 * The kit's kit/ci.json says how its heroes walk ("dirs") and what must have
 * changed ("expect_true", "expect_nonempty"), as for scripts/ci/kit_check.py.
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decodeNative, makeSave } from "../../src/save.ts";
import { WorldStore } from "../../src/store.ts";
import type { WorldSession } from "../../src/session.ts";
import { REPO, exited, freePort, gameCopy, killAll, removeGame, run, skip, ticketing, waitFor, waitPort, type Running } from "./helpers.ts";

const AUTOSAVE_S = 1;
type State = Record<string, any>;

/** Fields that only change by playing (no input after the reconnect, so they hold still). */
const PROGRESS: Record<string, string[]> = {
  platformer: ["coins", "goals"],
  arena: ["xp", "kills"],
  "open-world": ["beacons"],
};
/** Test hooks for the restored server: kits whose world plays by itself are held still (T-24c). */
const FREEZE_RESTORED: Record<string, string[]> = { arena: ["--ci-freeze"] };
/** How far a hero may drift between the save and the first look after reconnecting (gravity, pushes). */
const DRIFT: Record<string, number> = { platformer: 4, arena: 40, "open-world": 1.5 };

function lookup(state: unknown, path: string): unknown {
  let v: any = state;
  for (const k of path.split(".")) {
    if (!v || typeof v !== "object" || !(k in v)) return undefined;
    v = v[k];
  }
  return v;
}

function dist(a: number[], b: number[]): number {
  return Math.hypot(...a.map((x, i) => x - (b[i] ?? 0)));
}

for (const kit of ["platformer", "arena", "open-world"]) {
  const ci = JSON.parse(readFileSync(join(REPO, "games/_kits", kit, "kit/ci.json"), "utf8")) as {
    dirs: string[];
    expect_true?: string[];
    expect_nonempty?: string[];
  };
  // ci.json paths are into world.state(); saves hold the WorldState itself.
  const mustBeTrue = (ci.expect_true ?? []).map((p) => p.replace(/^world\./, ""));
  const mustHave = (ci.expect_nonempty ?? []).map((p) => p.replace(/^world\./, ""));
  const slug = `mp-${kit}`;

  describe(`saves on the ${kit} kit with a real game server`, { skip }, () => {
    let game = "";
    let data = "";
    let store: WorldStore;
    // T-24d: the worlds take signed world tickets, as the party server's game host runs them.
    const t = ticketing();
    let party = "";

    before(() => {
      game = gameCopy(`_kits/${kit}`);
      data = mkdtempSync(join(tmpdir(), `bp-kit-data-${kit}-`));
      store = new WorldStore({ dataDir: data });
    });
    after(() => {
      store?.close();
      if (game) removeGame(game);
      if (data) rmSync(data, { recursive: true, force: true });
    });

    async function server(s: WorldSession, extra: string[] = []): Promise<{ srv: Running; port: number; token: string }> {
      const port = await freePort();
      const token = randomBytes(8).toString("hex");
      party = s.world.partyId;
      const srv = run(game, `server-${port}`, ["--server", `--port=${port}`, `--token=${token}`, `--party=${party}`, ...s.args(), ...extra], t.envFor(party));
      s.attach(srv.proc);
      await waitPort(port, 60000);
      return { srv, port, token };
    }

    /** A headless friend called Sam (a world ticket for `member`); walks `dir` for a moment (or not), writes what it sees to <out>/state.json. */
    function sam(port: number, token: string, member: string, dir?: string): { c: Running; view: () => State | undefined } {
      const out = join(game, `view-${member}-${port}`);
      const c = run(game, `${member}-${port}`, [
        `--url=ws://127.0.0.1:${port}/?ticket=${encodeURIComponent(t.ticket(party, member))}`, `--token=${token}`, "--name=Sam",
        `--ci-out=${out}`, `--ci-hold=${dir ?? "right"}`, `--ci-hold-s=${dir ? 1.5 : 0}`,
      ]);
      const view = () => {
        const f = join(out, "state.json");
        return existsSync(f) ? (JSON.parse(readFileSync(f, "utf8")) as State) : undefined;
      };
      return { c, view };
    }

    function saved(worldId: string, i = 0): State {
      const top = store.saves(worldId)[i];
      assert.ok(top, "a save exists");
      return decodeNative(JSON.parse(store.readSave(top.id)).state) as State;
    }

    function changed(state: State): boolean {
      return mustBeTrue.every((p) => lookup(state, p) === true) &&
        mustHave.every((p) => { const v = lookup(state, p); return !!v && Object.keys(v as object).length > 0; });
    }

    /** Start, wait for the load report, stop (saves what the game holds), return both. */
    async function startStop(party: string) {
      const s = store.session(party, slug, { gameVersion: "check", autosaveSeconds: 30, ingestEveryMs: 100 });
      let loaded: any;
      s.on("loaded", (r) => (loaded = r));
      const { srv } = await server(s);
      try {
        await waitFor("load report", () => loaded !== undefined, 60000);
        await s.stop(srv.proc);
        return { loaded, top: store.saves(s.world.id)[0]!, state: saved(s.world.id), log: srv.log() };
      } finally {
        await killAll(srv);
      }
    }

    test("kill -9 mid-session: both Sams reconnect to the world as it was, losing at most one autosave interval", async () => {
      const party = `p-${kit}-crash`;
      const s1 = store.session(party, slug, { gameVersion: "build-1", autosaveSeconds: AUTOSAVE_S, ingestEveryMs: 100 });
      const one = await server(s1);
      const a = sam(one.port, one.token, "m-sam-a", ci.dirs[0]);
      const b = sam(one.port, one.token, "m-sam-b", ci.dirs[1] ?? ci.dirs[0]);
      let killedAt = 0;
      let lastSaveMs = 0;
      try {
        await waitFor("an autosave with both Sams and the world changed", () => {
          const top = store.saves(s1.world.id)[0];
          if (!top) return false;
          const st = saved(s1.world.id);
          return !!st.players?.["m-sam-a"] && !!st.players?.["m-sam-b"] && changed(st);
        }, 60000);
        const autosaves = () => (one.srv.log().match(/\(autosave\)/g) ?? []).length;
        const n = autosaves();
        await waitFor("two more autosaves", () => autosaves() >= n + 2, 20000);
        // Pull the plug at a random point between two autosaves.
        await new Promise((r) => setTimeout(r, Math.random() * AUTOSAVE_S * 1000));
        one.srv.proc.kill("SIGKILL");
        killedAt = Date.now();
        await exited(one.srv.proc);
        const all = [...one.srv.log().matchAll(/persist: saved save-(\d+)-\d+\.json/g)];
        lastSaveMs = Number(all.at(-1)?.[1] ?? 0);
      } finally {
        await killAll(a.c, b.c, one.srv);
      }
      const age = killedAt - lastSaveMs;
      // One interval, plus the frame and process timing between the save and the kill.
      assert.ok(age <= AUTOSAVE_S * 1000 + 500, `the last save was ${age} ms old at the kill, more than one ${AUTOSAVE_S} s autosave interval`);
      await waitFor("the session ingested the last save", () => store.saves(s1.world.id)[0]?.reason === "autosave");
      const atKill = saved(s1.world.id);
      const top = store.saves(s1.world.id)[0]!;
      assert.equal(top.stateVersion, 2);
      assert.equal(atKill.kit, kit);
      assert.equal(atKill.players["m-sam-a"].name, "Sam");
      assert.equal(atKill.players["m-sam-b"].name, "Sam");
      assert.ok(changed(atKill), `the save has the scripted changes: ${JSON.stringify(mustBeTrue.concat(mustHave))}`);

      // A new server (same party, same world) loads it; both Sams come back.
      const s2 = store.session(party, slug, { gameVersion: "build-1", autosaveSeconds: 30, ingestEveryMs: 100 });
      let loaded: any;
      s2.on("loaded", (r) => (loaded = r));
      // The arena keeps playing on its own (spawns, saws), so its restored world
      // is held still until we have looked: what each Sam sees is then exactly
      // the save, not the save plus a lucky kill (T-24c; the other kits only move
      // by input and need no hold).
      const two = await server(s2, FREEZE_RESTORED[kit] ?? []);
      // The other Sam first this time: peers and join order differ, the save must not care.
      const b2 = sam(two.port, two.token, "m-sam-b");
      const a2 = sam(two.port, two.token, "m-sam-a");
      try {
        await waitFor("load report", () => loaded !== undefined, 60000);
        assert.equal(loaded.ok, true, JSON.stringify(loaded));
        assert.equal(loaded.saveId, top.id, "the newest save loaded");
        for (const [who, friend] of [["m-sam-a", a2], ["m-sam-b", b2]] as const) {
          // T-15d: a display name is not in the save: each client sends its own
          // right after its hero spawns, so a friend can see the other hero for
          // a moment as "Player N". Wait until both names have arrived.
          await waitFor(`${who} sees both Sams`, () => {
            const p = friend.view()?.world?.players;
            return ["m-sam-a", "m-sam-b"].every((m) => p?.[m]?.name === "Sam");
          }, 60000);
          const view = friend.view()!.world as State;
          for (const m of ["m-sam-a", "m-sam-b"]) {
            const was = atKill.players[m];
            const now = view.players[m];
            assert.equal(now.name, "Sam");
            for (const f of PROGRESS[kit]!) assert.equal(now[f], was[f], `${who} sees ${m}'s ${f} as saved`);
            const d = dist(now.pos, was.pos);
            assert.ok(d <= DRIFT[kit]!, `${who} sees ${m} ${d.toFixed(1)} from the saved place`);
          }
          assert.ok(changed(view), `${who} sees the changed world`);
          if (kit !== "arena") {
            // Coins, critters and beacons: every taken or stomped thing is still taken for this friend.
            for (const [id, thing] of Object.entries(atKill.things as State)) {
              for (const flag of ["collected", "dead"]) {
                if (flag in thing) assert.equal(view.things[id][flag], thing[flag], `${who} sees ${id}.${flag}`);
              }
            }
          } else {
            assert.deepEqual(Object.keys(view.enemies).sort(), Object.keys(atKill.enemies).sort(), `${who} sees the saved enemies`);
          }
        }
        await s2.stop(two.srv.proc);
      } finally {
        await killAll(a2.c, b2.c, two.srv);
      }
    });

    test("round trip: stop, start, stop again keeps the same players and world", async () => {
      const party = `p-${kit}-crash`; // continues the world above, now with nobody in it
      const first = await startStop(party);
      assert.equal(first.loaded.ok, true);
      const second = await startStop(party);
      assert.equal(second.loaded.ok, true);
      assert.deepEqual(second.state.players, first.state.players, "offline players are saved exactly");
      assert.deepEqual(second.state.legacy_players, {});
      assert.ok(changed(second.state));
      for (const key of ["level", "generator"]) assert.deepEqual(second.state[key], first.state[key]);
      assert.deepEqual(Object.keys(second.state.things ?? second.state.enemies).sort(),
        Object.keys(first.state.things ?? first.state.enemies).sort());
    });

    test("an old save (state 1, players by name) is migrated on load", async () => {
      const donor = saved(store.world(`p-${kit}-crash`, slug).id);
      const v1: State = { ...donor, version: 1, players: { Sam: { ...donor.players["m-sam-a"] } } };
      delete v1.legacy_players;
      delete v1.players.Sam.name;
      const w = store.world(`p-${kit}-old`, slug);
      store.addSave(w.id, makeSave(v1, { stateVersion: 1, gameVersion: "old-build" }));
      const r = await startStop(`p-${kit}-old`);
      assert.equal(r.loaded.ok, true, JSON.stringify(r.loaded));
      assert.equal(r.loaded.migrated_from, 1);
      assert.equal(r.top.stateVersion, 2);
      assert.equal(r.state.version, 2);
      assert.deepEqual(r.state.players, {});
      assert.deepEqual(Object.keys(r.state.legacy_players), ["Sam"], "kept until a Sam comes back");
      assert.ok(changed(r.state), "the world in the old save came back");
    });
  });
}
