--!nocheck
-- BuildParty's Lune test runner for Roblox places (T-35).
--
--   lune run tools/roblox/test.luau <game folder> [result.json]
--
-- Runs every *.spec.luau anywhere under the game folder against the mock layer in tools/roblox/mock/roblox.luau, prints
-- one PASS or FAIL line per test, then "lune: N passed, M failed", and exits
-- 1 when any test (or spec file) fails. A game with no specs passes with a
-- note. With a result path, it last writes
-- {"done":true,"passed":N,"failed":M} there; check.sh's test step passes
-- only when that file says done with 0 failed (T-35b).
--
-- Each spec file's top level and each test run in their own coroutine: a
-- test that yields (coroutine.yield, or game code that does) and is not
-- finished after the resume FAILS ("yielded and never finished"), instead
-- of suspending the runner, which made Lune exit 0 early (T-35b, H1). Each
-- spec file gets a freshly loaded mock layer, so one spec cannot change
-- the mocks for the next (L3). Spec and game code see only the Luau standard library plus the
-- mocked Roblox globals and the runner's globals: no Lune fs, net or
-- process, so a spec cannot reach the machine through the runner.
--
-- Spec globals: describe(name, fn), it(name, fn), expect(v).toBe(x) /
-- .toEqual(x) / .toBeTruthy() / .toBeFalsy() / .toBeNil() / .toBeCloseTo(x, eps?)
-- / .toThrow(pattern?) / .never.<matcher>, and `rbx`:
--   rbx.require("src/shared/Score.luau")   -- a ModuleScript's value
--   local place = rbx.place()              -- a fresh mocked DataModel built
--   place.game, place.localPlayer          --   from default.project.json
--   place.run("src/server/Main.server.luau")
--   place.require("src/shared/Score.luau")
local fs = require("@lune/fs")
local luau = require("@lune/luau")
local process = require("@lune/process")
local serde = require("@lune/serde")

-- The mock layer sits next to this file. Loaded afresh for every spec file
-- (below); `mock` is the current spec file's copy.
local HERE = string.match(debug.info(1, "s"), "^(.*)/[^/]*$") or "."
local MOCK_PATH = HERE .. "/mock/roblox.luau"
local MOCK_SOURCE = fs.readFile(MOCK_PATH)
local function loadMock()
	return luau.load(MOCK_SOURCE, { debugName = "mock/roblox" })()
end
local mock = loadMock()

local gameDir = process.args[1]
local resultPath = process.args[2]
if not gameDir or gameDir == "" then
	print("usage: lune run tools/roblox/test.luau <game folder>")
	process.exit(2)
end
gameDir = string.gsub(gameDir, "/+$", "")

local function join(a: string, b: string): string
	if a == "" or a == "." then
		return b
	end
	return a .. "/" .. b
end

-- The game folder, read once up front on the main thread. Lune's fs calls
-- may yield the calling thread, and specs run in coroutines that must not
-- yield (below), so spec-time lookups (rbx.place(), require) read this
-- snapshot instead of the disk. Paths are relative to the game folder.
local snapDirs: { [string]: { string } } = {}
local snapFiles: { [string]: string } = {}
local function snapshot(rel: string)
	local names = fs.readDir(join(gameDir, rel))
	table.sort(names)
	snapDirs[rel] = names
	for _, name in names do
		local child = join(rel, name)
		local full = join(gameDir, child)
		if fs.isDir(full) then
			snapshot(child)
		elseif string.match(name, "%.luau?$") or string.match(name, "%.json$") then
			snapFiles[child] = fs.readFile(full)
		else
			snapFiles[child] = ""
		end
	end
end
snapshot("")

-- "a/./b/../c/" -> "a/c"; nil when it leaves the game folder.
local function norm(path: string): string?
	local parts = {}
	for seg in string.gmatch(path, "[^/]+") do
		if seg == ".." then
			if #parts == 0 then
				return nil
			end
			table.remove(parts)
		elseif seg ~= "." then
			table.insert(parts, seg)
		end
	end
	return table.concat(parts, "/")
end
local vfs = {}
function vfs.isDir(path: string): boolean
	local n = norm(path)
	return n ~= nil and snapDirs[n] ~= nil
end
function vfs.isFile(path: string): boolean
	local n = norm(path)
	return n ~= nil and snapFiles[n] ~= nil
end
function vfs.exists(path: string): boolean
	return vfs.isDir(path) or vfs.isFile(path)
end
function vfs.readDir(path: string): { string }
	local n = norm(path)
	local names = n and snapDirs[n]
	if not names then
		error("not a folder in the game: " .. path, 0)
	end
	return table.clone(names)
end
function vfs.readFile(path: string): string
	local n = norm(path)
	local text = n and snapFiles[n]
	if not text then
		error("not a file in the game: " .. path, 0)
	end
	return text
end

-- Standard library a spec or game script may use (no Lune modules).
local STD = {
	"assert",
	"error",
	"getmetatable",
	"ipairs",
	"next",
	"pairs",
	"pcall",
	"print",
	"rawequal",
	"rawget",
	"rawlen",
	"rawset",
	"select",
	"setmetatable",
	"tonumber",
	"tostring",
	"type",
	"unpack",
	"xpcall",
	"gcinfo",
	"math",
	"string",
	"table",
	"coroutine",
	"utf8",
	"bit32",
	"buffer",
	"vector",
}

local function baseEnv(): { [string]: any }
	local env = {}
	for _, k in STD do
		env[k] = (getfenv(0) :: any)[k]
	end
	env.typeof = mock.typeof
	env.os = { clock = os.clock, time = os.time, date = os.date }
	env.Vector3 = mock.Vector3
	env.Color3 = mock.Color3
	env.UDim2 = mock.UDim2
	env.Enum = mock.Enum
	env.Instance = mock.Instance
	env.task = mock.task
	env.warn = function(...)
		print("warn:", ...)
	end
	env.tick = os.clock
	env.time = os.clock
	env._G = env
	return env
end

local function compile(path: string, env)
	local source = vfs.readFile(path)
	return luau.load(source, { debugName = path, environment = env, injectGlobals = false })
end

-- Rojo's file rules: X.server.luau -> Script, X.client.luau -> LocalScript,
-- X.luau -> ModuleScript, a folder -> Folder (init.* files make the folder that script).
local function scriptFor(file: string): (string?, string?)
	for _, ext in { ".luau", ".lua" } do
		for _, rule in { { ".server" .. ext, "Script" }, { ".client" .. ext, "LocalScript" }, { ext, "ModuleScript" } } do
			local suffix = rule[1]
			if #file > #suffix and string.sub(file, -#suffix) == suffix then
				return string.sub(file, 1, #file - #suffix), rule[2]
			end
		end
	end
	return nil, nil
end

-- A fresh mocked DataModel with the project's scripts placed where Rojo puts them.
local function newPlace()
	if not vfs.isFile("default.project.json") then
		error("no default.project.json in " .. gameDir, 0)
	end
	local project = serde.decode("json", vfs.readFile("default.project.json"))
	local game, services, player = mock.newGame()
	local sources = {} -- instance -> game-relative path
	local byPath = {} -- game-relative path -> instance
	local loaded = {} -- ModuleScript -> value

	local function mount(dirPath: string, parent)
		for _, name in vfs.readDir(dirPath) do
			local rel = join(dirPath, name)
			if vfs.isDir(rel) then
				local initKind, initPath
				for _, f in vfs.readDir(rel) do
					local base, kind = scriptFor(f)
					if base == "init" then
						initKind, initPath = kind, join(rel, f)
					end
				end
				local folder = mock.Instance.new(initKind or "Folder")
				folder.Name = name
				if initPath then
					sources[folder], byPath[initPath] = initPath, folder
				end
				folder.Parent = parent
				mount(rel, folder)
			else
				local base, kind = scriptFor(name)
				if base and base ~= "init" and not string.find(name, "%.spec%.lua") then
					local s = mock.Instance.new(kind)
					s.Name = base
					sources[s], byPath[rel] = rel, s
					s.Parent = parent
				end
			end
		end
	end

	local function node(tree, inst)
		for key, child in tree do
			if string.sub(key, 1, 1) ~= "$" and type(child) == "table" then
				local target = inst:FindFirstChild(key)
				-- "$path" is a string, or { optional = "..." } (mounted only if it exists).
				local mounted = child["$path"]
				if type(mounted) == "table" then
					mounted = mounted.optional
				end
				if type(mounted) == "string" and not vfs.exists(mounted) then
					mounted = nil
				end
				local fileKind = nil
				if mounted and vfs.isFile(mounted) then
					local _, kind = scriptFor(mounted)
					fileKind = kind
				end
				if not target then
					target = mock.Instance.new(fileKind or child["$className"] or "Folder")
					target.Name = key
					target.Parent = inst
				end
				if mounted then
					local p = mounted
					if vfs.isDir(p) then
						mount(p, target)
					else
						-- A single file mounted at a named node (its class comes from the file name in Rojo).
						if scriptFor(p) then
							sources[target], byPath[p] = p, target
						end
					end
				end
				node(child, target)
			end
		end
	end
	node(project.tree or {}, game)

	local function envFor(scriptInstance, client: boolean)
		local env = baseEnv()
		env.game = game
		env.workspace = services.Workspace
		env.script = scriptInstance
		env.require = function(target)
			if type(target) == "string" then
				error("require(" .. target .. "): Roblox code requires a ModuleScript instance, not a path", 2)
			end
			if not mock.isInstance(target) or not target:IsA("ModuleScript") then
				error("require: not a ModuleScript", 2)
			end
			if loaded[target] == nil then
				local path = sources[target]
				if not path then
					error("require: " .. target:GetFullName() .. " has no source file", 2)
				end
				local value = compile(path, envFor(target, client))()
				loaded[target] = if value == nil then false else value
			end
			return loaded[target] or nil
		end
		return env
	end

	local place = { game = game, localPlayer = player, services = services }
	function place.instance(path: string)
		local inst = byPath[path]
		if not inst then
			error(path .. " is not mounted by default.project.json", 2)
		end
		return inst
	end
	function place.run(path: string)
		local inst = place.instance(path)
		local client = inst.ClassName == "LocalScript"
		compile(path, envFor(inst, client))()
	end
	function place.require(path: string)
		local inst = place.instance(path)
		return envFor(inst, false).require(inst)
	end
	return place
end

-- describe / it / expect -----------------------------------------------------

local function deepEqual(a, b): boolean
	if a == b then
		return true
	end
	if type(a) ~= "table" or type(b) ~= "table" then
		return false
	end
	if getmetatable(a) ~= getmetatable(b) then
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

local function show(v): string
	if type(v) == "string" then
		return string.format("%q", v)
	end
	if type(v) == "table" and not getmetatable(v) then
		local ok, s = pcall(serde.encode, "json", v)
		if ok then
			return s
		end
	end
	return tostring(v)
end

local function expect(actual)
	local function matchers(negate: boolean)
		local m = {}
		local function check(pass: boolean, msg: string)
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
			check(
				type(actual) == "number" and math.abs(actual - x) <= (eps or 1e-6),
				show(actual) .. " to be close to " .. show(x)
			)
		end
		function m.toThrow(pattern: string?)
			local ok, err = pcall(actual)
			local pass = not ok and (pattern == nil or string.find(tostring(err), pattern) ~= nil)
			check(
				pass,
				"function to throw"
					.. (pattern and (" matching " .. show(pattern)) or "")
					.. (ok and " (it returned)" or (", got " .. tostring(err)))
			)
		end
		return m
	end
	local m = matchers(false)
	m.never = matchers(true)
	return m
end

-- Collect and run ------------------------------------------------------------

local function findSpecs(dir: string, out: { string })
	local names = vfs.readDir(dir)
	for _, name in names do
		local rel = join(dir, name)
		if vfs.isDir(rel) then
			findSpecs(rel, out)
		elseif string.match(name, "%.spec%.luau?$") then
			table.insert(out, rel)
		end
	end
	return out
end

-- The last thing the runner does: the record check.sh's test step reads.
local function finish(passed: number, failed: number)
	if resultPath and resultPath ~= "" then
		fs.writeFile(resultPath, string.format('{"done":true,"passed":%d,"failed":%d}\n', passed, failed))
	end
	process.exit(if failed > 0 then 1 else 0)
end

-- Runs fn in its own coroutine. Returns ok and, when not ok, why: an error,
-- or a yield that left it unfinished (nothing resumes it again).
local function runIsolated(fn): (boolean, string?)
	local co = coroutine.create(fn)
	local ok, err = coroutine.resume(co)
	if not ok then
		local msgOk, msg = pcall(tostring, err)
		if not msgOk or type(msg) ~= "string" then
			return false, "(error value could not be shown)"
		end
		-- Lune wraps a coroutine's error as "runtime error: <msg>" plus a
		-- traceback; keep the one line the old xpcall runner printed.
		msg = string.gsub(string.match(msg, "^[^\n]*") or msg, "^runtime error: ", "")
		return false, msg
	end
	if coroutine.status(co) ~= "dead" then
		pcall(coroutine.close, co)
		return false, "yielded and never finished (a spec must not yield)"
	end
	return true, nil
end

local specs = findSpecs("", {})
if #specs == 0 then
	print("lune: no *.spec.luau files in " .. gameDir .. " (nothing to test)")
	finish(0, 0)
end

-- Every spec must parse on its own before any spec code runs (T-37): a spec that does not parse alone
-- could close its wrapper in the in-place bundle (server/engines/roblox/opencloud/bundle.ts).
local unparsed = 0
for _, spec in specs do
	local ok, err = pcall(compile, spec, {})
	if not ok then
		unparsed += 1
		print(string.format("FAIL %s (could not load): %s", spec, tostring(err)))
	end
end
if unparsed > 0 then
	print(string.format("lune: 0 passed, %d failed (specs that do not parse)", unparsed))
	finish(0, unparsed)
end

local passed, failed = 0, 0
for _, spec in specs do
	mock = loadMock()
	local tests = {}
	local prefix = {}
	local env = baseEnv()
	env.describe = function(name: string, fn)
		table.insert(prefix, name)
		fn()
		table.remove(prefix)
	end
	env.it = function(name: string, fn)
		local full = table.concat(prefix, " > ")
		table.insert(tests, { name = (full ~= "" and full .. " > " or "") .. name, fn = fn })
	end
	env.expect = expect
	env.rbx = {
		place = newPlace,
		require = function(path: string)
			return newPlace().require(path)
		end,
	}
	local ok, err = runIsolated(function()
		compile(spec, env)()
	end)
	if not ok then
		failed += 1
		print(string.format("FAIL %s (could not load): %s", spec, tostring(err)))
	end
	for _, t in tests do
		local tok, terr = runIsolated(t.fn)
		if tok then
			passed += 1
			print(string.format("PASS %s > %s", spec, t.name))
		else
			failed += 1
			print(string.format("FAIL %s > %s: %s", spec, t.name, terr))
		end
	end
end

print(string.format("lune: %d passed, %d failed", passed, failed))
finish(passed, failed)
