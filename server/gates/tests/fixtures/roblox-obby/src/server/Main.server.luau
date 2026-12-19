--!strict
-- Builds the platforms and owns each player's checkpoint (the server decides).
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Course = require(ReplicatedStorage.Shared.Course)

for i = 1, Course.PLATFORMS do
	local part = Instance.new("Part")
	part.Name = "Platform" .. i
	part.Anchored = true
	part.Size = Vector3.new(6, 1, 6)
	part.Position = Course.platformPosition(i)
	part:SetAttribute("Checkpoint", i)
	part.Parent = workspace
end

local reached = Instance.new("RemoteEvent")
reached.Name = "ReachedCheckpoint"
reached.Parent = ReplicatedStorage

reached.OnServerEvent:Connect(function(player: Player, index: unknown)
	if typeof(index) ~= "number" then
		return
	end
	local current = player:GetAttribute("Checkpoint")
	local now = if typeof(current) == "number" then current else 0
	player:SetAttribute("Checkpoint", Course.nextCheckpoint(now, index))
end)

Players.PlayerAdded:Connect(function(player: Player)
	player:SetAttribute("Checkpoint", 0)
end)
