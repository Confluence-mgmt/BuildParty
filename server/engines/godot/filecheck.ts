/**
 * Godot's check of changed scripts on top of a good game (moved here from
 * server/app/src/queue.ts `rebaseGate` by T-34, unchanged): the merge queue's
 * rebase gate reaches it through the Godot adapter's checkChanged().
 *
 * It parses every script that differs from the live game with Godot
 * (`--check-only`). Without Godot it accepts (the world's own load is the last
 * check: a patch that fails there is undone).
 *
 * `--check-only` needs Godot's global class cache (`class_name` lookups), which
 * a fresh copy lacks: it comes from the live world's imported build
 * (`classCache`) when no changed script adds, drops or renames a class_name
 * (a class_name change takes the restart path anyway); otherwise the copy is
 * imported first (about 5 s). Godot runs async, so the server keeps serving.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { checkPartyProject, godotEnv, type GodotEnv } from "../../sandbox/src/godot-env.ts";
import { runGodot } from "../../sandbox/src/run.ts";
import { readTree } from "../../mergequeue/src/queue.ts";
import type { FileCheckResult } from "../types.ts";

/** Runs Godot without blocking the party server's event loop; never rejects. */
function godotRun(godot: string, args: string[], timeoutMs: number, env: GodotEnv): Promise<string> {
  return new Promise((res) => {
    // T-26b: party code runs in this editor run: allowlisted env only (no app secrets). T-26c: in the sandbox.
    const child = runGodot("import", godot, args, { env: env.env, limits: { timeoutMs } });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout = (stdout + d).slice(-4 * 1024 * 1024)));
    child.stderr.on("data", (d) => (stderr = (stderr + d).slice(-4 * 1024 * 1024)));
    child.once("error", () => undefined);
    child.once("close", () => res(`${stdout}${stderr}${child.killedBy?.startsWith("ran longer") ? "\nParse Error: the Godot check timed out" : ""}`));
  });
}

const CLASS_LINE = /^\s*class_name\s+\w+/m;
const classNameOf = (d: Buffer | null | undefined) => (d ? (d.toString("utf8").match(CLASS_LINE)?.[0].trim() ?? "") : "");

export async function checkChangedScripts(godot: string | undefined, copyDir: string, liveDir: string, classCache?: () => string | undefined): Promise<FileCheckResult & { refused?: boolean }> {
      const live = readTree(liveDir);
      const copy = readTree(copyDir);
      // T-94: a GUT test (extends GutTest) in a game without addons/gut (test-only addons stay with the
      // kit) never runs in the world and cannot parse here; a worker that updates a kit test must not be refused.
      const noGut = ![...copy.keys()].some((f) => f.startsWith("addons/gut/"));
      // Only under tests/, and only when the script's first statement is the extends line.
      const firstStatement = (d: Buffer) => d.toString("utf8").split("\n").map((l) => l.trim()).find((l) => l && !l.startsWith("#") && !l.startsWith("@")) ?? "";
      const gutTest = (f: string, d: Buffer | null | undefined) => noGut && /(^|\/)tests\//.test(f) && !!d && /^extends\s+GutTest\b/.test(firstStatement(d));
      const scripts = [...copy].filter(([f, d]) => f.endsWith(".gd") && !(live.get(f)?.equals(d!) ?? false) && !gutTest(f, d)).map(([f]) => f);
      const errors: string[] = [];
      // T-26b: refuse editor code (plugins, @tool, GDExtension) before Godot opens the copy.
      const safe = checkPartyProject(copyDir);
      if (!safe.ok) return { ok: false, refused: true, reason: safe.reason, checked: 0 };
      const genv = godot && scripts.length ? godotEnv() : undefined;
      try {
      if (godot && genv && scripts.length) {
        const classesMoved =
          scripts.some((f) => classNameOf(copy.get(f)) !== classNameOf(live.get(f))) ||
          [...live.keys()].some((f) => f.endsWith(".gd") && !copy.has(f) && classNameOf(live.get(f)) !== "");
        const cache = classCache?.();
        // The world's build can be older than the folder (a class_name merged, restart not run yet): every
        // class the folder declares must be in the cache, else import the copy.
        const declared = [...live]
          .filter(([f]) => f.endsWith(".gd"))
          .map(([, d]) => classNameOf(d).replace(/^class_name\s+/, ""))
          .filter(Boolean);
        const cached = cache !== undefined && existsSync(cache) ? readFileSync(cache, "utf8") : undefined;
        let imported = false;
        if (!classesMoved && cached !== undefined && declared.every((c) => cached.includes(`&"${c}"`))) {
          mkdirSync(join(copyDir, ".godot"), { recursive: true });
          copyFileSync(cache!, join(copyDir, ".godot", "global_script_class_cache.cfg"));
        } else {
          await godotRun(godot, ["--headless", "--path", copyDir, "--import"], 180_000, genv);
          imported = true;
        }
        const parseErrors = async (): Promise<string[]> => {
          // At most 4 Godots at once (each is 100-200 MB).
          const outs: string[] = new Array(scripts.length);
          let next = 0;
          await Promise.all(
            Array.from({ length: Math.min(4, scripts.length) }, async () => {
              for (let i = next++; i < scripts.length; i = next++)
                outs[i] = await godotRun(godot, ["--headless", "--path", copyDir, "--check-only", "--script", `res://${scripts[i]}`], 60_000, genv);
            }),
          );
          // --script mode loads no autoloads, so "Identifier not found: <Autoload>" (a Compile Error) is noise; a parse error is not.
          return outs.flatMap((out, i) =>
            out
              .split("\n")
              .filter((l) => /Parse Error/.test(l))
              .map((l) => `${scripts[i]}: ${l.trim()}`),
          );
        };
        let found = await parseErrors();
        // T-94: a script that preloads a resource using a texture (arena's weapons) needs the copy's
        // assets imported; the class cache alone is not enough. Import once and check again.
        if (!imported && found.some((e) => /Could not preload resource|referenced non-existent resource/.test(e))) {
          await godotRun(godot, ["--headless", "--path", copyDir, "--import"], 180_000, genv);
          found = await parseErrors();
        }
        errors.push(...found);
      }
      } finally {
        genv?.dispose();
      }
      const ok = errors.length === 0;
      const reason = ok ? `${scripts.length} changed script(s) parse on top of the live game${godot ? "" : " (no Godot: not checked)"}` : errors.slice(0, 5).join("\n");
      return { ok, reason, checked: scripts.length };
}
