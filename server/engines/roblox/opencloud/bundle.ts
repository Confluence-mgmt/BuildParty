// T-37: one Luau script that runs a game's *.spec.luau files inside a real
// Roblox place (Open Cloud Luau Execution). Real Roblox has no loadstring by
// default and no file system, so the specs are bundled: each spec's source
// becomes the body of a function that gets the same globals the Lune runner
// gives (describe, it, expect, rbx). rbx.require(path) finds the script's
// instance in the live place from default.project.json and calls the real
// require; rbx.place() is the live DataModel (server scripts already run in
// the session, so place.run of a server script only checks it exists; a
// client script has no player there, so its tests report SKIP). Matchers
// are the Lune runner's (tools/roblox/test.luau). The script returns
// { passed, failed, skipped, tests = { { name, ok, skipped, error } } }.
import { randomBytes } from "node:crypto";
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { blocksBalance } from "../luau-scan.ts";

/** Luau Execution takes scripts up to 4 MB. */
export const MAX_SCRIPT_BYTES = 4 * 1024 * 1024;

const SKIP_DIRS = new Set(["node_modules", ".git"]);
const SAFE_PATH = /^[\w./ -]+$/;
/** Instance names the bundle can write as plain Luau strings. */
const SAFE_NAME = /^[\w .-]{1,100}$/;

/** Every *.spec.luau in the game, game-relative and sorted (like the Lune runner, hidden and build folders included). */
export function specFiles(gameDir: string): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir).sort()) {
      const abs = join(dir, name);
      const st = lstatSync(abs, { throwIfNoEntry: false });
      if (!st || st.isSymbolicLink()) continue;
      if (st.isDirectory()) {
        if (!SKIP_DIRS.has(name)) walk(abs);
      } else if (/\.spec\.luau?$/.test(name)) out.push(relative(gameDir, abs));
    }
  };
  walk(gameDir);
  return out;
}

/**
 * Instance names (service first) for each script file default.project.json
 * maps: "src/shared/Score.luau" -> ["ReplicatedStorage", "Shared", "Score"].
 * Rojo's rules: .server/.client suffixes drop, init files name their folder.
 */
export function scriptPaths(project: unknown, files: string[]): Record<string, string[]> {
  const mounts: { dir: string; names: string[] }[] = [];
  const walk = (node: Record<string, unknown>, names: string[]) => {
    const p = typeof node.$path === "string" ? node.$path : typeof (node.$path as { optional?: unknown })?.optional === "string" ? (node.$path as { optional: string }).optional : undefined;
    if (p !== undefined) mounts.push({ dir: p.replace(/^\.\/|\/+$/g, ""), names });
    for (const [k, v] of Object.entries(node)) if (!k.startsWith("$") && v && typeof v === "object" && !Array.isArray(v)) walk(v as Record<string, unknown>, [...names, k]);
  };
  const tree = (project as { tree?: unknown })?.tree;
  if (tree && typeof tree === "object") walk(tree as Record<string, unknown>, []);
  mounts.sort((a, b) => b.dir.length - a.dir.length);
  const out: Record<string, string[]> = {};
  for (const f of files) {
    const m = mounts.find((x) => f === x.dir || f.startsWith(`${x.dir}/`));
    if (!m || m.names.length === 0) continue;
    if (f === m.dir) {
      if (m.names.every((n) => SAFE_NAME.test(n))) out[f] = m.names;
      continue;
    }
    const parts = f.slice(m.dir.length + 1).split("/");
    const last = parts.pop()!.replace(/\.luau?$/, "").replace(/\.(server|client)$/, "");
    const names = last === "init" ? [...m.names, ...parts] : [...m.names, ...parts, last];
    if (names.every((n) => SAFE_NAME.test(n))) out[f] = names;
  }
  return out;
}

const lua = (s: string) => JSON.stringify(s); // a JSON string of SAFE_PATH characters is a valid Luau string

export interface BundleOptions {
  /** Luau inserted first, before the runner (tests: stand-ins for game and require). */
  prelude?: string;
  /** The report nonce (default: random). */
  nonce?: string;
}

/** The runner script for gameDir's specs. Throws when the script would pass Luau Execution's 4 MB limit. */
export function bundleSpecs(gameDir: string, o: BundleOptions = {}): { script: string; specs: string[]; nonce: string } {
  const projectFile = join(gameDir, "default.project.json");
  if (lstatSync(projectFile).isSymbolicLink()) throw new Error("default.project.json is a symlink");
  const project = JSON.parse(readFileSync(projectFile, "utf8"));
  const all: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir).sort()) {
      const abs = join(dir, name);
      const st = lstatSync(abs, { throwIfNoEntry: false });
      if (!st || st.isSymbolicLink()) continue;
      if (st.isDirectory()) {
        if (!SKIP_DIRS.has(name)) walk(abs);
      } else if (/\.luau?$/.test(name)) all.push(relative(gameDir, abs));
    }
  };
  walk(gameDir);
  const paths = scriptPaths(project, all.filter((f) => !/\.spec\.luau?$/.test(f) && SAFE_PATH.test(f)));
  const specs = specFiles(gameDir).filter((f) => SAFE_PATH.test(f));
  const nonce = o.nonce ?? randomBytes(16).toString("hex");
  const sources = specs.map((s) => {
    const src = readFileSync(join(gameDir, s), "utf8");
    // A spec whose blocks do not balance could close its wrapper function and run code at the
    // bundle's top level. Refuse it here; the Lune test step (each spec loaded alone as a chunk
    // by the real Luau parser) is the authoritative check and must pass before this runs.
    const b = blocksBalance(src);
    if (!b.ok) throw new Error(`${s} cannot be bundled: ${b.reason}`);
    return src;
  });
  const lines = [
    "--!nocheck",
    "-- BuildParty in-place spec runner (T-37), generated by server/engines/roblox/opencloud/bundle.ts.",
    o.prelude ?? "",
    // The runner is built first, so every builtin it uses is captured before any spec code exists,
    // and its state, paths, skip markers and report nonce live inside this closure, out of the
    // specs' sight. It copies the spec list itself and can run once.
    "local __bpRunner = (function()",
    RUNTIME,
    `\tlocal __BP_NONCE = ${lua(nonce)}`,
    "\tlocal __BP_NAMES = {",
    ...specs.map((s) => `\t\t${lua(s)},`),
    "\t}",
    "\tlocal __BP_PATHS_INIT = {",
    ...Object.entries(paths).map(([f, names]) => `\t\t[${lua(f)}] = { ${names.map(lua).join(", ")} },`),
    "\t}",
    "\tfor k, v in __BP_PATHS_INIT do",
    "\t\t__BP_PATHS[k] = v",
    "\tend",
    "\tlocal used = false",
    "\treturn function(specList)",
    "\t\tif used then",
    '\t\t\terror("the spec runner runs once")',
    "\t\tend",
    "\t\tused = true",
    "\t\tlocal list = tclone(specList)",
    "\t\tfor i, name in __BP_NAMES do",
    "\t\t\t__bpRun(name, list[i])",
    "\t\tend",
    "\t\treturn { passed = __bpCount.passed, failed = __bpCount.failed, skipped = __bpCount.skipped, specs = #__BP_NAMES, nonce = __BP_NONCE, tests = __bpResults }",
    "\tend",
    "end)()",
    // Spec bodies: each becomes a function that gets the runner's describe/it/expect/rbx.
    "local __bpSpecs = {}",
    ...specs.map((_, i) => `__bpSpecs[${i + 1}] = function(describe, it, expect, rbx)\n${sources[i]}\nend`),
    "return __bpRunner(__bpSpecs)",
    "",
  ];
  const script = lines.join("\n");
  if (Buffer.byteLength(script) > MAX_SCRIPT_BYTES) throw new Error(`the spec bundle is ${Buffer.byteLength(script)} bytes, over Luau Execution's 4 MB limit`);
  return { script, specs, nonce };
}

// The runner, inside the closure the bundle builds before any spec is defined. Every builtin it uses
// is captured here, so a spec that replaces pcall, string.find or game cannot change how others count.
const RUNTIME = String.raw`
	local pcall, xpcall, error, tostring, type, getmetatable, setmetatable, select, rawequal = pcall, xpcall, error, tostring, type, getmetatable, setmetatable, select, rawequal
	local sformat, smatch, ssub, sfind, mabs = string.format, string.match, string.sub, string.find, math.abs
	local tinsert, tremove, tconcat, tclone = table.insert, table.remove, table.concat, table.clone
	local game, require = game, require
	local __BP_PATHS = {}
	-- The skip error place.run threw during the current test (a fresh table each time, never shown to specs as a key).
	local skipError, skipReason = nil, nil

	local function find(path)
		local names = __BP_PATHS[path]
		if not names then
			error("rbx: " .. tostring(path) .. " is not a script default.project.json maps", 3)
		end
		local inst = game:GetService(names[1])
		for i = 2, #names do
			local child = inst:WaitForChild(names[i], 10)
			if not child then
				error("rbx: " .. path .. " is not in the place (no " .. names[i] .. ")", 3)
			end
			inst = child
		end
		return inst
	end

	local rbx = {}
	function rbx.require(path)
		return require(find(path))
	end
	function rbx.place()
		local place = { game = game, localPlayer = nil, instance = find, require = rbx.require }
		place.services = setmetatable({}, {
			__index = function(_, name)
				return game:GetService(name)
			end,
		})
		function place.run(path)
			if smatch(path, "%.client%.luau?$") then
				if not __BP_PATHS[path] then
					error("rbx: " .. tostring(path) .. " is not a script default.project.json maps", 2)
				end
				skipError, skipReason = {}, path .. " is a client script: a Luau Execution session has no player"
				error(skipError, 2)
			end
			find(path) -- server scripts already run in the session
		end
		return place
	end

	local function show(v)
		if type(v) == "string" then
			return sformat("%q", v)
		end
		return tostring(v)
	end

	local function deepEqual(a, b)
		if a == b then
			return true
		end
		if type(a) ~= "table" or type(b) ~= "table" or getmetatable(a) ~= getmetatable(b) then
			return false
		end
		for k, v in a do
			if not deepEqual(v, b[k]) then
				return false
			end
		end
		for k in b do
			if a[k] == nil then
				return false
			end
		end
		return true
	end

	local function expect(actual)
		local function matchers(negate)
			local m = {}
			local function check(pass, msg)
				if pass == negate then
					error((negate and "expected not: " or "expected: ") .. msg, 3)
				end
			end
			function m.toBe(x)
				check(actual == x, show(actual) .. " to be " .. show(x))
			end
			function m.toEqual(x)
				check(deepEqual(actual, x), show(actual) .. " to equal " .. show(x))
			end
			function m.toBeTruthy()
				check(not not actual, show(actual) .. " to be truthy")
			end
			function m.toBeFalsy()
				check(not actual, show(actual) .. " to be falsy")
			end
			function m.toBeNil()
				check(actual == nil, show(actual) .. " to be nil")
			end
			function m.toBeCloseTo(x, eps)
				check(type(actual) == "number" and mabs(actual - x) <= (eps or 1e-6), show(actual) .. " to be close to " .. show(x))
			end
			function m.toThrow(pattern)
				local ok, err = pcall(actual)
				local pass = not ok and (pattern == nil or sfind(tostring(err), pattern) ~= nil)
				check(pass, "function to throw" .. (pattern and (" matching " .. show(pattern)) or "") .. (ok and " (it returned)" or (", got " .. tostring(err))))
			end
			return m
		end
		local m = matchers(false)
		m.never = matchers(true)
		return m
	end

	local __bpResults = {}
	local __bpCount = { passed = 0, failed = 0, skipped = 0 }
	local function record(name, ok, skipped, err)
		if skipped then
			__bpCount.skipped += 1
		elseif ok then
			__bpCount.passed += 1
		else
			__bpCount.failed += 1
		end
		tinsert(__bpResults, { name = name, ok = ok, skipped = skipped, error = if err then ssub(err, 1, 300) else nil })
	end

	local function __bpRun(spec, body)
		local tests, prefix = {}, {}
		local function describe(name, fn)
			tinsert(prefix, name)
			fn()
			tremove(prefix)
		end
		local function it(name, fn)
			local full = tconcat(prefix, " > ")
			tinsert(tests, { name = (full ~= "" and full .. " > " or "") .. tostring(name), fn = fn })
		end
		local ok, err = pcall(body, describe, it, expect, rbx)
		if not ok then
			record(spec .. " (could not load)", false, false, tostring(err))
		end
		for _, t in tests do
			skipError, skipReason = nil, nil
			local tok, terr = xpcall(t.fn, function(e)
				return e
			end)
			if tok then
				record(spec .. " > " .. t.name, true, false, nil)
			elseif skipError ~= nil and rawequal(terr, skipError) then
				record(spec .. " > " .. t.name, false, true, skipReason)
			else
				local okText, text = pcall(tostring, terr)
				record(spec .. " > " .. t.name, false, false, if okText then text else "(error)")
			end
		end
	end
`;
