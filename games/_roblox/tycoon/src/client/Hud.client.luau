--!strict
-- Client entry for the tycoon kit (T-36): cash, income and rebirths from
-- the player's attributes.
local Players = game:GetService("Players")

local player = Players.LocalPlayer
local gui = Instance.new("ScreenGui")
gui.Name = "TycoonHud"
gui.ResetOnSpawn = false
local label = Instance.new("TextLabel")
label.Name = "CashLabel"
label:SetAttribute("BPId", "tycoon.hud.cash")
label.Size = UDim2.fromOffset(300, 40)
label.Position = UDim2.fromOffset(12, 12)
label.Parent = gui
gui.Parent = player:WaitForChild("PlayerGui")

local function num(name: string): number
	local v = player:GetAttribute(name)
	return if typeof(v) == "number" then v else 0
end

local function refresh()
	local text = string.format("$%d (+%d/s)", num("Cash"), num("Income"))
	if num("Rebirths") > 0 then
		text ..= string.format(" · Rebirth %d", num("Rebirths"))
	end
	if num("Plot") == 0 then
		text = "All plots are taken"
	end
	label.Text = text
end

for _, name in { "Cash", "Income", "Rebirths", "Plot" } do
	player:GetAttributeChangedSignal(name):Connect(refresh)
end
refresh()
