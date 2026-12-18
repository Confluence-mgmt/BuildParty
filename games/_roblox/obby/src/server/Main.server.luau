--!strict
-- Server entry for the obby kit (T-36): builds the course, then wires Game
-- to Players, the checkpoints' Touched events and the DataStore.
local DataStoreService = game:GetService("DataStoreService")
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")

local Shared = ReplicatedStorage:WaitForChild("Shared")
local Config = require(Shared:WaitForChild("Config"))
local Course = require(Shared:WaitForChild("Course"))
local MemoryStore = require(Shared:WaitForChild("MemoryStore"))
local Save = require(Shared:WaitForChild("Save"))
local Game = require(script.Parent:WaitForChild("Game"))

-- The real DataStore; MemoryStore when it is unavailable (Studio without API access).
local ok, store = pcall(function()
	return DataStoreService:GetDataStore(Config.SAVE_NAME)
end)
local saver = Save.new(if ok then store :: any else MemoryStore.new(), Game.saveOptions())
local obby = Game.new({
	save = saver,
	clock = function()
		return workspace:GetServerTimeNow()
	end,
})

local course = Course.build(workspace)

local function playerFrom(hit: BasePart): Player?
	local model = hit:FindFirstAncestorOfClass("Model")
	return if model then Players:GetPlayerFromCharacter(model) else nil
end

for _, part in course:GetChildren() do
	if not part:IsA("BasePart") then
		continue
	end
	local stage = part:GetAttribute("Stage")
	if typeof(stage) == "number" then
		part.Touched:Connect(function(hit: BasePart)
			local player = playerFrom(hit)
			if player then
				obby.touch(player, stage)
			end
		end)
	elseif part:GetAttribute("Hazard") == true then
		part.Touched:Connect(function(hit: BasePart)
			local model = hit:FindFirstAncestorOfClass("Model")
			local humanoid = model and model:FindFirstChildOfClass("Humanoid")
			if humanoid and playerFrom(hit) then
				humanoid.Health = 0
			end
		end)
	end
end

local function onPlayer(player: Player)
	obby.join(player)
	player.CharacterAdded:Connect(function(character: Model)
		-- Respawn at the last checkpoint reached.
		task.defer(function()
			character:PivotTo(CFrame.new(Course.spawnPosition(obby.respawnStage(player))))
		end)
	end)
end

Players.PlayerAdded:Connect(onPlayer)
for _, player in Players:GetPlayers() do
	onPlayer(player)
end
Players.PlayerRemoving:Connect(function(player: Player)
	obby.leave(player)
end)
game:BindToClose(function()
	obby.saveAll()
end)
