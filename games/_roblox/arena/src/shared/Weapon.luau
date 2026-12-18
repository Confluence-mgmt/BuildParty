--!strict
-- Builds the arena's starter weapon (T-36): a Tool "Bonk" (BPId
-- "arena.weapon.bonk") with a Handle. The server puts it in StarterPack and
-- sends every swing through Game.hit.
local Weapon = {}

Weapon.NAME = "Bonk"

function Weapon.build(parent: Instance): Tool
	local old = parent:FindFirstChild(Weapon.NAME)
	if old then
		old:Destroy()
	end
	local tool = Instance.new("Tool")
	tool.Name = Weapon.NAME
	tool:SetAttribute("BPId", "arena.weapon.bonk")
	tool.CanBeDropped = false
	local handle = Instance.new("Part")
	handle.Name = "Handle"
	handle.Size = Vector3.new(1, 4, 1)
	handle.Color = Color3.fromRGB(255, 120, 60)
	handle:SetAttribute("BPId", "arena.weapon.bonk.handle")
	handle.Parent = tool
	tool.Parent = parent
	return tool
end

return Weapon
