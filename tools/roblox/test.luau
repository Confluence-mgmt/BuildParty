--!nocheck
-- BuildParty's Lune test runner for Roblox places (T-35).
--
--   lune run tools/roblox/test.luau <game folder>
--
-- Runs every *.spec.luau anywhere under the game folder against the mock layer in tools/roblox/mock/roblox.luau, prints
-- one PASS or FAIL line per test, then "lune: N passed, M failed", and exits
-- 1 when any test (or spec file) fails. A game with no specs passes with a
-- note. Spec and game code see only the Luau standard library plus the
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

-- The mock layer sits next to this file.
local mock = require("./mock/roblox")

local gameDir = process.args[1]
local doneFile = process.args[2]
if not gameDir or gameDir == "" then
	print("usage: lune run tools/roblox/test.luau <game folder> [done file]")
	process.exit(2)
end
gameDir = string.gsub(gameDir, "/+$", "")

local function join(a: string, b: string): string
	if a == "" or a == "." then
		return b
	end
	return a .. "/" .. b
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
	local source = fs.readFile(join(gameDir, path))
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
	local projectFile = join(gameDir, "default.project.json")
	if not fs.isFile(projectFile) then
		error("no default.project.json in " .. gameDir, 0)
	end
	local project = serde.decode("json", fs.readFile(projectFile))
	local game, services, player = mock.newGame()
	local sources = {} -- instance -> game-relative path
	local byPath = {} -- game-relative path -> instance
	local loaded = {} -- ModuleScript -> value

	local function mount(dirPath: string, parent)
		for _, name in fs.readDir(join(gameDir, dirPath)) do
			local rel = join(dirPath, name)
			if fs.isDir(join(gameDir, rel)) then
				local initKind, initPath
				for _, f in fs.readDir(join(gameDir, rel)) do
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
				if type(mounted) == "string" and not fs.metadata(join(gameDir, mounted)).exists then
					mounted = nil
				end
				local fileKind = nil
				if mounted and fs.isFile(join(gameDir, mounted)) then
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
					if fs.isDir(join(gameDir, p)) then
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
	local names = fs.readDir(join(gameDir, dir))
	table.sort(names)
	for _, name in names do
		local rel = join(dir, name)
		if fs.isDir(join(gameDir, rel)) then
			findSpecs(rel, out)
		elseif string.match(name, "%.spec%.luau?$") then
			table.insert(out, rel)
		end
	end
	return out
end

local specs = findSpecs("", {})
if #specs == 0 then
	print("lune: no *.spec.luau files in " .. gameDir .. " (nothing to test)")
	if doneFile then
		fs.writeFile(doneFile, "done 0 0\n")
	end
	process.exit(0)
end

-- Every spec must parse on its own before any spec code runs (T-37): a spec that yields or exits early
-- must not keep later specs from being checked, and a spec that does not parse alone could close its
-- wrapper in the in-place bundle (server/engines/roblox/opencloud/bundle.ts).
local unparsed = 0
for _, spec in specs do
	local ok, err = pcall(compile, spec, baseEnv())
	if not ok then
		unparsed += 1
		print(string.format("FAIL %s (could not load): %s", spec, tostring(err)))
	end
end
if unparsed > 0 then
	print(string.format("lune: 0 passed, %d failed (specs that do not parse)", unparsed))
	process.exit(1)
end

local passed, failed = 0, 0
for _, spec in specs do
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
	local ok, err = pcall(function()
		compile(spec, env)()
	end)
	if not ok then
		failed += 1
		print(string.format("FAIL %s (could not load): %s", spec, tostring(err)))
	end
	for _, t in tests do
		local tok, terr = xpcall(t.fn, function(e)
			return tostring(e)
		end)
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
-- The done file (argument 2) proves the run reached its end: a spec that yields the main thread makes
-- Lune exit 0 without getting here. Specs have no fs or process, so they cannot write it.
if doneFile then
	fs.writeFile(doneFile, string.format("done %d %d\n", passed, failed))
end
process.exit(if failed > 0 then 1 else 0)
