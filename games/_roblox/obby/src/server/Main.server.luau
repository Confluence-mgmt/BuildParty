--!strict
-- Server entry for the obby kit (T-36): builds the course, then wires Game
-- to Players, the checkpoints' Touched events, the DataStore and an
-- autosave every minute.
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

-- Moves a fresh character once Roblox has placed it: CharacterAdded fires
-- before the character is in the workspace, and an early PivotTo can be
-- overwritten by the default spawn.
local function placeCharacter(character: Model, position: () -> Vector3)
	task.spawn(function()
		-- Give up after 10 s (a character destroyed before it spawned).
		if not character:WaitForChild("HumanoidRootPart", 10) then
			return
		end
		local waited = 0
		while not character:IsDescendantOf(workspace) do
			if waited > 10 then
				return
			end
			waited += task.wait(0.1)
		end
		task.wait()
		character:PivotTo(CFrame.new(position()))
	end)
end

local function onPlayer(player: Player)
	-- Respawn at the last checkpoint reached. Connected before join, which
	-- waits on the save load, so no character is missed.
	local function spawnAt(): Vector3
		return Course.spawnPosition(obby.respawnStage(player))
	end
	player.CharacterAdded:Connect(function(character: Model)
		placeCharacter(character, spawnAt)
	end)
	if player.Character then
		placeCharacter(player.Character, spawnAt)
	end
	obby.join(player)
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

-- Autosave every minute (T-35b), as the tycoon does: a server crash loses
-- at most a minute of best times.
task.spawn(function()
	while true do
		task.wait(60)
		obby.saveAll()
	end
end)
