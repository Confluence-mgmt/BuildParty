--!strict
-- Server entry for the tycoon kit (T-36): builds the plots, then wires
-- Game to Players, the buy and rebirth buttons' Touched events, the
-- DataStore and an income loop (with an autosave every minute).
local DataStoreService = game:GetService("DataStoreService")
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")

local Shared = ReplicatedStorage:WaitForChild("Shared")
local Config = require(Shared:WaitForChild("Config"))
local MemoryStore = require(Shared:WaitForChild("MemoryStore"))
local Plot = require(Shared:WaitForChild("Plot"))
local Save = require(Shared:WaitForChild("Save"))
local Game = require(script.Parent:WaitForChild("Game"))

local ok, store = pcall(function()
	return DataStoreService:GetDataStore(Config.SAVE_NAME)
end)
local folder = Plot.buildAll(workspace)
-- Set below: moves a player's character onto their plot.
local placeOnPlot: (player: Player) -> () = function() end
local tycoon = Game.new({
	save = Save.new(if ok then store :: any else MemoryStore.new(), Game.saveOptions()),
	clock = os.clock,
	plots = folder,
	-- A join that waited for the player's old session (a quick rejoin), or
	-- a plot freed for a waiting player: put the character on the plot.
	joined = function(player: Player)
		placeOnPlot(player)
	end,
})

local function playerFrom(hit: BasePart): Player?
	local model = hit:FindFirstAncestorOfClass("Model")
	return if model then Players:GetPlayerFromCharacter(model) else nil
end

for _, part in folder:GetDescendants() do
	if not part:IsA("BasePart") then
		continue
	end
	local plot = part:GetAttribute("Plot")
	local itemId = part:GetAttribute("ItemId")
	if typeof(plot) ~= "number" then
		continue
	end
	local isRebirth = part.Name == "Rebirth"
	if typeof(itemId) == "string" or isRebirth then
		part.Touched:Connect(function(hit: BasePart)
			local player = playerFrom(hit)
			-- Only the plot's owner can press its buttons.
			if not player or tycoon.plotOf(player) ~= plot then
				return
			end
			if isRebirth then
				tycoon.rebirth(player)
			elseif typeof(itemId) == "string" then
				tycoon.buy(player, itemId)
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

local function onCharacter(player: Player, character: Model)
	local index = tycoon.plotOf(player)
	if index then
		placeCharacter(character, function(): Vector3
			return Plot.origin(index) + Vector3.new(0, 5, 0)
		end)
	end
end

placeOnPlot = function(player: Player)
	if player.Character then
		onCharacter(player, player.Character)
	end
end

local function onPlayer(player: Player)
	-- Spawn on the player's own plot. Connected before join, which waits on
	-- the save load, so no character is missed; join calls `joined` (above)
	-- once the plot is claimed, which places a character already there.
	player.CharacterAdded:Connect(function(character: Model)
		onCharacter(player, character)
	end)
	tycoon.join(player)
end

Players.PlayerAdded:Connect(onPlayer)
for _, player in Players:GetPlayers() do
	onPlayer(player)
end
Players.PlayerRemoving:Connect(function(player: Player)
	tycoon.leave(player)
end)
game:BindToClose(function()
	tycoon.saveAll()
end)

task.spawn(function()
	local sinceSave = 0
	while true do
		task.wait(Config.TICK)
		tycoon.step()
		sinceSave += Config.TICK
		if sinceSave >= 60 then
			sinceSave = 0
			tycoon.saveAll()
		end
	end
end)
