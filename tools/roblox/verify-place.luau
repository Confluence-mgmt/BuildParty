--!nocheck
-- Checks a built place before check.sh keeps it (T-35): every script in the
-- .rbxl must be exactly a .lua/.luau file that the other steps linted,
-- type-checked and tested. So no code reaches a place through a meta file,
-- $properties, a model file, a sync rule, an escape or a format Rojo adds
-- later: whatever Rojo read, the built Source must equal a checked file.
--
--   lune run tools/roblox/verify-place.luau <game folder> <place.rbxl> <sourcemap.json>
--
-- Rules: a LuaSourceContainer must be a Script, LocalScript or
-- ModuleScript; at each instance path, the multiset of script Sources must
-- equal the multiset of the .lua/.luau files the sourcemap lists there.
local fs = require("@lune/fs")
local process = require("@lune/process")
local roblox = require("@lune/roblox")
local serde = require("@lune/serde")

local game, placeFile, sourcemapFile = process.args[1], process.args[2], process.args[3]
local ALLOWED = { Script = true, LocalScript = true, ModuleScript = true }

-- path -> list of expected Sources (checked files)
local expected = {}
local function walkMap(node, path: string)
	for _, f in node.filePaths or {} do
		if string.match(f, "%.luau?$") then
			local full = if string.sub(f, 1, 1) == "/" then f else game .. "/" .. f
			expected[path] = expected[path] or {}
			table.insert(expected[path], fs.readFile(full))
		end
	end
	for _, c in node.children or {} do
		walkMap(c, path .. "/" .. c.name)
	end
end
walkMap(serde.decode("json", fs.readFile(sourcemapFile)), "")

local place = roblox.deserializePlace(fs.readFile(placeFile))
local db = roblox.getReflectionDatabase()
local actual = {}
local problems = {}
local function pathOf(inst): string
	local parts = {}
	local i = inst
	while i and i.ClassName ~= "DataModel" do
		table.insert(parts, 1, i.Name)
		i = i.Parent
	end
	return "/" .. table.concat(parts, "/")
end
for _, inst in place:GetDescendants() do
	-- Fail closed: a class this Lune does not know could be a newer script class.
	if db:GetClass(inst.ClassName) == nil then
		table.insert(
			problems,
			string.format("%s is a %s, a class the pinned Lune does not know", pathOf(inst), inst.ClassName)
		)
	elseif inst:IsA("LuaSourceContainer") then
		local path = pathOf(inst)
		if not ALLOWED[inst.ClassName] then
			table.insert(
				problems,
				string.format("%s is a %s (only Script, LocalScript, ModuleScript)", path, inst.ClassName)
			)
		else
			actual[path] = actual[path] or {}
			table.insert(actual[path], inst.Source)
		end
	end
end

local function same(a, b): boolean
	a, b = table.clone(a or {}), table.clone(b or {})
	if #a ~= #b then
		return false
	end
	table.sort(a)
	table.sort(b)
	for i = 1, #a do
		if a[i] ~= b[i] then
			return false
		end
	end
	return true
end

for path, sources in actual do
	if not same(sources, expected[path]) then
		table.insert(
			problems,
			string.format("%s: its Source is not the checked .lua/.luau file (or the file has CRLF line endings)", path)
		)
	end
end
for path, sources in expected do
	if not same(sources, actual[path]) and actual[path] == nil then
		table.insert(problems, string.format("%s: the checked file is not in the place", path))
	end
end

if #problems > 0 then
	table.sort(problems)
	for _, p in problems do
		print("script source outside the checked files: " .. p)
	end
	process.exit(1)
end
local n = 0
for _, s in actual do
	n += #s
end
print(string.format("place verified: %d scripts, each exactly a checked .lua/.luau file", n))
