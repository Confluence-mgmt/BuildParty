--!strict
-- Spawns the smoke place's pickup part. A ModuleScript, so the server script
-- stays one line and specs can call it against the mock layer.
local Spawner = {}

Spawner.PART_NAME = "SmokePickup"
Spawner.POSITION = Vector3.new(0, 5, 0)

function Spawner.spawn(parent: Instance): Part
	local part = Instance.new("Part")
	part.Name = Spawner.PART_NAME
	part.Anchored = true
	part.Size = Vector3.new(2, 2, 2)
	part.Position = Spawner.POSITION
	part.Color = Color3.fromRGB(255, 196, 0)
	part:SetAttribute("Points", 0)
	part.Parent = parent
	return part
end

return Spawner
