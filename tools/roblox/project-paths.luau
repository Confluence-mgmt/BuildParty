--!nocheck
-- Lists every "$path" a Rojo project mounts (T-35), one per line, resolved
-- against the folder of the project file that names it, following nested
-- *.project.json files, then (given a sourcemap) every file Rojo would
-- build in. check.sh's project step rejects any that leave the game folder,
-- so a place can only contain the game's own files.
--
--   lune run tools/roblox/project-paths.luau <game folder> [sourcemap.json]
local fs = require("@lune/fs")
local process = require("@lune/process")
local serde = require("@lune/serde")

local game = process.args[1] or "."

local function dirOf(path: string): string
	return string.match(path, "^(.*)/[^/]*$") or "."
end

local seen = {}
local function visit(projectFile: string, depth: number)
	if depth > 16 then
		error("project files nest more than 16 deep: " .. projectFile, 0)
	end
	local ok, project = pcall(serde.decode, "json", fs.readFile(projectFile))
	if not ok or type(project) ~= "table" then
		error("not a valid project file: " .. projectFile, 0)
	end
	local base = dirOf(projectFile)
	local function walk(node)
		if type(node) ~= "table" then
			return
		end
		for key, child in node do
			if key == "$path" then
				local p = if type(child) == "table" then child.optional else child
				if type(p) ~= "string" then
					error("$path must be a string in " .. projectFile, 0)
				end
				local full = if string.sub(p, 1, 1) == "/" then p else base .. "/" .. p
				print(full)
				if string.match(p, "%.project%.json$") and fs.isFile(full) and not seen[full] then
					seen[full] = true
					visit(full, depth + 1)
				end
			elseif type(child) == "table" then
				walk(child)
			end
		end
	end
	walk(project.tree)
end

visit(game .. "/default.project.json", 0)

-- With a sourcemap (rojo sourcemap --include-non-scripts), also every file
-- Rojo would put in the place, relative paths resolved against the game.
local sourcemap = process.args[2]
if sourcemap then
	local function files(node)
		for _, f in node.filePaths or {} do
			print(if string.sub(f, 1, 1) == "/" then f else game .. "/" .. f)
		end
		for _, c in node.children or {} do
			files(c)
		end
	end
	files(serde.decode("json", fs.readFile(sourcemap)))
end
