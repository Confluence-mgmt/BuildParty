/**
 * A made game with a recipe and things that must never be shown (T-29
 * redaction test): buddy chat and memory, tokens, run logs, keys and emails
 * planted inside the recipe files themselves.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { GameStore } from "../../gamestore/src/index.ts";
import { tinyKit } from "../../gamestore/tests/helpers.ts";

export function write(dir: string, f: string, body: string | Buffer): void {
  mkdirSync(dirname(join(dir, f)), { recursive: true });
  writeFileSync(join(dir, f), body);
}

/** A 1x1 PNG. */
export const PNG_1PX = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

/** Strings planted in the game that no gallery response may contain. */
export const SECRETS = [
  "ana.private@example.com",
  "ben@friends.test",
  "sk-ant-api03-PLANTEDsecretKEY1234567890abcdef",
  "sk-proj-PLANTEDopenaiKEY1234567890",
  "AKIAPLANTED000000000",
  "ghp_PLANTEDgithubTOKEN000000000000000000",
  "hunter2-planted-password",
  "PLANTED-CHAT-the-secret-plan-is-ours",
  "PLANTED-MEMORY-ben-likes-cats",
  "PLANTED-HOST-TOKEN",
  "PLANTED-RUN-LOG",
  "Qx7PLANTEDmemberToken0aZ9bY8cX7dW6eV5fU4g",
];

export interface MadeGame {
  id: string;
  /** The tag published in tests. */
  version: string;
}

/**
 * A store game with versions bp-v1 and bp-v2, a recipe with planted secrets,
 * a party build per version in `playDir` (<id>--v<n>/index.html).
 */
export function madeGame(store: GameStore, id: string, o: { playDir?: string; parties?: string[]; credits?: string[]; title?: string; genre?: string; plan?: unknown } = {}): MadeGame {
  store.create(id, { fromKit: tinyKit(), kitName: "tiny" }, { credits: o.credits ?? ["Ana", "Ben"] });
  for (const p of o.parties ?? []) store.addParty(id, p);
  const ws = store.workspace(id);
  const title = o.title ?? "Glow Caves";
  write(
    ws,
    ".buildparty/GameSoul.md",
    `# ${title}\n\n**Pitch:** Light the caves together before the dark eats your torches.\n\n**Core loop (30s):** run, light, hop\n\n## Build\n\n- **Genre:** ${o.genre ?? "Platformer"}\n- **Kit:** \`mp-platformer\`\n\nAsk ana.private@example.com for the level notes.\nOur key was sk-ant-api03-PLANTEDsecretKEY1234567890abcdef (oops).\n`,
  );
  write(ws, ".buildparty/style-bible.md", "# Style bible\n\n## Palette\n\n- #112233 night\n\npassword: hunter2-planted-password\n");
  write(
    ws,
    ".buildparty/plan.json",
    JSON.stringify(
      o.plan ?? {
        version: 1,
        revision: 2,
        lanes: [
          { id: "lane-1", name: "Caves", focus: "levels and torches", ownerId: "m-ana" },
          { id: "lane-2", name: "Sound", focus: "music", ownerId: "director" },
        ],
        tasks: [
          { id: "t1", laneId: "lane-1", title: "Torches light the cave", acceptance: ["A lit torch glows"] },
          { id: "t2", laneId: "lane-2", title: "Echo music", acceptance: ["Music plays in caves; mail ben@friends.test"] },
        ],
      },
      null,
      2,
    ),
  );
  write(ws, ".buildparty/plan-history/rev-1.json", '{"revision":1,"note":"first plan, token: Qx7PLANTEDmemberToken0aZ9bY8cX7dW6eV5fU4g"}\n');
  write(ws, ".buildparty/prompts/director.md", "Make the caves glow. AWS AKIAPLANTED000000000 must not show.\n");
  write(
    ws,
    ".buildparty/assets.json",
    JSON.stringify({
      version: 1,
      assets: [
        { id: "a1", kind: "sprite", file: "assets/generated/torch.png", provider: "placeholder", model: "shapes", license: "CC0 (made by BuildParty)", prompt: "a torch, key sk-proj-PLANTEDopenaiKEY1234567890" },
      ],
    }),
  );
  write(ws, ".buildparty/style-frames/frame-1.png", PNG_1PX);
  // Never part of a recipe.
  write(ws, ".buildparty/chat.json", '{"messages":["PLANTED-CHAT-the-secret-plan-is-ours"]}');
  write(ws, ".buildparty/buddy-memory.json", '{"ben":"PLANTED-MEMORY-ben-likes-cats"}');
  write(ws, ".buildparty/tokens.json", '{"host":"PLANTED-HOST-TOKEN"}');
  write(ws, ".buildparty/runs/r1/harness.log", "PLANTED-RUN-LOG ghp_PLANTEDgithubTOKEN000000000000000000");
  write(ws, "player.gd", "extends Node2D\n");
  store.commit(id, "Build the caves");
  store.tag(id, "bp-v1");
  write(ws, "player.gd", "extends Node2D\n# faster\n");
  store.commit(id, "Faster hero");
  store.tag(id, "bp-v2");
  if (o.playDir) {
    for (const n of [1, 2]) write(o.playDir, `${id}--v${n}/index.html`, `<!doctype html><html><body><canvas id="game"></canvas><p id="who">${title} v${n}</p></body></html>`);
  }
  return { id, version: "bp-v2" };
}

/** Throws with the first planted secret found in `text`. */
export function assertNoSecrets(text: string, where: string): void {
  for (const s of SECRETS) if (text.includes(s)) throw new Error(`${where} leaks "${s}"`);
}
