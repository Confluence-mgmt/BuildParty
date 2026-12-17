/**
 * T-15 acceptance (server side): three friends through the real party server
 * with the real agents and scripted fake models, pitches to a play link.
 * The browser version of this flow is app/web/tests/party-e2e.
 */
import { test } from "node:test";
import { runThreeFriends } from "./party-run.ts";

test("three friends: pitches, merge and vote, GameSoul, realize votes, lanes, approval, dry build, play link", { timeout: 240_000 }, async () => {
  await runThreeFriends({ models: "fake", budgetUsd: 10 });
});
