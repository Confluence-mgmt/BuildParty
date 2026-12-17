/** T-31 store: the audit log is append-only and chained; every admin action writes one row; levels and their gates. */
import { test } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import {
  allowedLevels,
  createSafety,
  FakeSafetyClassifier,
  fits,
  imageLevelRule,
  levelRule,
  maxLevel,
  parseLevel,
  SafetyStore,
  viewerSees,
  type AdminAction,
} from "../src/index.ts";
import { FakeGallery } from "./helpers.ts";

const noAuth = { accountFor: () => undefined, requireAccount: () => undefined };

test("the audit log refuses UPDATE and DELETE, and a row changed behind SQLite's back breaks the chain", () => {
  const sqlite = new Database(":memory:");
  const s = new SafetyStore(sqlite);
  s.audit({ actor: "a_mike", action: "hide", targetKind: "game", targetId: "g1", note: "x" });
  s.audit({ actor: "a_mike", action: "restore", targetKind: "game", targetId: "g1" });
  assert.equal(s.verifyAudit(), true);
  assert.throws(() => sqlite.prepare("UPDATE safety_audit SET note = 'edited'").run(), /append-only/);
  assert.throws(() => sqlite.prepare("DELETE FROM safety_audit").run(), /append-only/);
  assert.equal(s.auditLog().length, 2);
  // Someone who drops the triggers and edits a row is caught by the hash chain.
  sqlite.exec("DROP TRIGGER safety_audit_no_update");
  sqlite.prepare("UPDATE safety_audit SET note = 'edited' WHERE seq = 1").run();
  assert.equal(s.verifyAudit(), false);
  // Opening the store again puts the triggers back.
  new SafetyStore(sqlite);
  assert.throws(() => sqlite.prepare("UPDATE safety_audit SET note = 'again'").run(), /append-only/);
});

test("every admin action writes exactly one audit row with the actor, target and note", async () => {
  const sqlite = new Database(":memory:");
  const gallery = new FakeGallery();
  const safety = createSafety({ sqlite, auth: noAuth, classifier: new FakeSafetyClassifier(), gallery, log: () => undefined });
  const actions: [AdminAction, string][] = [
    ["hide", "g1"],
    ["restore", "g1"],
    ["unpublish", "g1"],
    ["ban", "a_bad"],
    ["unban", "a_bad"],
  ];
  for (const [action, target] of actions) {
    const n = safety.store.auditLog(1000).length;
    await safety.moderate("a_mike", action, target, `note for ${action}`);
    const log = safety.store.auditLog(1000);
    assert.equal(log.length, n + 1, action);
    assert.deepEqual(
      { actor: log[0]!.actor, action: log[0]!.action, targetId: log[0]!.targetId, note: log[0]!.note, kind: log[0]!.targetKind },
      { actor: "a_mike", action, targetId: target, note: `note for ${action}`, kind: action.endsWith("ban") ? "account" : "game" },
    );
  }
  assert.equal(safety.store.verifyAudit(), true);
  assert.deepEqual(gallery.calls, ["hide g1", "show g1", "unpublish g1"]);
});

test("a gallery that fails leaves no audit row and no state change (the action did not happen)", async () => {
  const sqlite = new Database(":memory:");
  const gallery = new FakeGallery();
  gallery.unpublish = () => {
    throw new Error("gallery down");
  };
  const safety = createSafety({ sqlite, auth: noAuth, classifier: new FakeSafetyClassifier(), gallery, log: () => undefined });
  await assert.rejects(safety.moderate("a_mike", "unpublish", "g1"), /gallery down/);
  assert.equal(safety.store.auditLog().length, 0);
  assert.equal(safety.store.gameState("g1").state, "visible");
});

test("content levels: order, gates, gallery default, prompt rules", () => {
  assert.deepEqual(allowedLevels(), ["everyone"], "the gallery shows Everyone by default");
  assert.deepEqual(allowedLevels("teen"), ["everyone", "teen"]);
  assert.deepEqual(allowedLevels("mature"), ["everyone", "teen", "mature"]);
  assert.equal(viewerSees(undefined, "teen"), false);
  assert.equal(viewerSees("teen", "teen"), true);
  assert.equal(viewerSees("teen", "mature"), false);
  assert.equal(fits("teen", "everyone"), false);
  assert.equal(fits("everyone", "mature"), true);
  assert.equal(maxLevel("teen", "everyone"), "teen");
  assert.equal(parseLevel("adults-only"), "everyone");
  for (const l of ["everyone", "teen", "mature"] as const) {
    assert.match(levelRule(l), /Never, at any level: sexual content involving minors/);
    assert.ok(imageLevelRule(l).length > 20);
  }
  assert.match(levelRule("everyone"), /no blood, no swearing/);
  assert.match(imageLevelRule("mature"), /no nudity/);

  const s = new SafetyStore(new Database(":memory:"));
  assert.equal(s.partyLevel("p"), "everyone");
  assert.equal(s.gameLevel("g"), "everyone");
  s.setLevel("party", "p", "mature");
  assert.equal(s.gameLevel("g", "p"), "mature");
  s.setLevel("game", "g", "teen");
  assert.equal(s.gameLevel("g", "p"), "teen", "the game's own level wins");
  assert.equal(s.viewerLevel(undefined), "everyone");
});
