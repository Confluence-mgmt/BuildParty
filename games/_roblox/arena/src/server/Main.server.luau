--!strict
-- Server entry for the arena kit (T-36): builds the arena and the starter
-- weapon, then wires Game to Players, characters, the DataStore and a
-- round loop.
local DataStoreService = game:GetService("DataStoreService")
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local StarterPack = game:GetService("StarterPack")

local Shared = ReplicatedStorage:WaitForChild("Shared")
local Arena = require(Shared:WaitForChild("Arena"))
local Config = require(Shared:WaitForChild("Config"))
local MemoryStore = require(Shared:WaitForChild("MemoryStore"))
local Save = require(Shared:WaitForChild("Save"))
local Game = require(script.Parent:WaitForChild("Game"))

local ok, store = pcall(function()
	return DataStoreService:GetDataStore(Config.SAVE_NAME)
end)
local folder = Arena.build(workspace)

local function rootOf(player: Player): BasePart?
	local character = player.Character
	local root = character and character:FindFirstChild("HumanoidRootPart")
	return if root and root:IsA("BasePart") then root else nil
end

local arena = Game.new({
	save = Save.new(if ok then store :: any else MemoryStore.new(), Game.saveOptions()),
	clock = function()
		return workspace:GetServerTimeNow()
	end,
	arena = folder,
	teleport = function(player: Player, position: Vector3)
		local character = player.Character
		if character then
			character:PivotTo(CFrame.new(position))
		end
	end,
})

-- The starter weapon: a tool whose swing hits every other player in range.
local tool = Instance.new("Tool")
tool.Name = "Bonk"
tool:SetAttribute("BPId", "arena.weapon.bonk")
tool.CanBeDropped = false
local handle = Instance.new("Part")
handle.Name = "Handle"
handle.Size = Vector3.new(1, 4, 1)
handle.Color = Color3.fromRGB(255, 120, 60)
handle.Parent = tool
tool.Parent = StarterPack

local function onCharacter(player: Player, character: Model)
	local humanoid = character:WaitForChild("Humanoid") :: Humanoid
	humanoid.Died:Connect(function()
		arena.knockout(player)
	end)
	task.defer(function()
		character:PivotTo(CFrame.new(arena.respawnPosition(player)))
	end)
	character.ChildAdded:Connect(function(child: Instance)
		if child:IsA("Tool") and child.Name == "Bonk" then
			child.Activated:Connect(function()
				local mine = rootOf(player)
				if not mine then
					return
				end
				for _, other in Players:GetPlayers() do
					local theirs = rootOf(other)
					local hum = other.Character and other.Character:FindFirstChildOfClass("Humanoid")
					if other ~= player and theirs and hum and hum.Health > 0 then
						local damage = arena.hit(player, other, (theirs.Position - mine.Position).Magnitude)
						if damage > 0 then
							hum:TakeDamage(damage)
						end
					end
				end
			end)
		end
	end)
end

local function onPlayer(player: Player)
	arena.join(player)
	player.CharacterAdded:Connect(function(character: Model)
		onCharacter(player, character)
	end)
	if player.Character then
		onCharacter(player, player.Character)
	end
end

Players.PlayerAdded:Connect(onPlayer)
for _, player in Players:GetPlayers() do
	onPlayer(player)
end
Players.PlayerRemoving:Connect(function(player: Player)
	arena.leave(player)
end)
game:BindToClose(function()
	arena.saveAll()
end)

task.spawn(function()
	while true do
		arena.step()
		task.wait(0.25)
	end
end)
