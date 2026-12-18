--!strict
-- Builds the arena from Config (T-36): a Folder "Arena" (BPId "arena.root")
-- holding the floor, spawn pads and the lobby pad. The server sets the
-- round attributes on this folder (Phase, Round, EndsAt, Winner), which
-- clients read.
local Config = require(script.Parent.Config)

local Arena = {}

Arena.FOLDER = "Arena"

local function pad(parent: Instance, name: string, id: string, size: Vector3, position: Vector3, color: Color3): Part
	local part = Instance.new("Part")
	part.Name = name
	part.Anchored = true
	part.Size = size
	part.Position = position
	part.Color = color
	part:SetAttribute("BPId", id)
	part.Parent = parent
	return part
end

function Arena.build(parent: Instance): Folder
	local old = parent:FindFirstChild(Arena.FOLDER)
	if old then
		old:Destroy()
	end
	local folder = Instance.new("Folder")
	folder.Name = Arena.FOLDER
	folder:SetAttribute("BPId", "arena.root")
	folder:SetAttribute("BPKit", Config.KIT)
	folder:SetAttribute("Phase", "waiting")
	folder:SetAttribute("Round", 0)
	pad(folder, "Floor", "arena.floor", Config.FLOOR_SIZE, Vector3.zero, Color3.fromRGB(70, 74, 90))
	pad(folder, "Lobby", "arena.lobby", Vector3.new(24, 1, 24), Config.LOBBY_POSITION, Color3.fromRGB(80, 200, 120))
	for i, position in Config.SPAWNS do
		local p = pad(
			folder,
			"Spawn" .. tostring(i),
			"arena.spawn." .. tostring(i),
			Vector3.new(6, 1, 6),
			position,
			Color3.fromRGB(255, 196, 0)
		)
		p.CanCollide = true
	end
	folder.Parent = parent
	return folder
end

-- Spawn pad positions in turn, so players spread out.
function Arena.spawnFor(index: number): Vector3
	local n = #Config.SPAWNS
	return Config.SPAWNS[((index - 1) % n) + 1] + Vector3.new(0, 4, 0)
end

function Arena.lobby(): Vector3
	return Config.LOBBY_POSITION + Vector3.new(0, 4, 0)
end

return Arena
