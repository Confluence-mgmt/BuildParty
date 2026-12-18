--!strict
-- Client entry for the obby kit (T-36): a small HUD from the player's
-- attributes (Stage, StageCount, LastTime, BestTime).
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Times = require(ReplicatedStorage:WaitForChild("Shared"):WaitForChild("Times"))

local player = Players.LocalPlayer
local gui = Instance.new("ScreenGui")
gui.Name = "ObbyHud"
gui.ResetOnSpawn = false
local label = Instance.new("TextLabel")
label.Name = "StatusLabel"
label:SetAttribute("BPId", "obby.hud.status")
label.Size = UDim2.fromOffset(260, 40)
label.Position = UDim2.fromOffset(12, 12)
label.Parent = gui
gui.Parent = player:WaitForChild("PlayerGui")

local function num(name: string): number?
	local v = player:GetAttribute(name)
	return if typeof(v) == "number" then v else nil
end

local function refresh()
	local stage, count = num("Stage") or 0, num("StageCount") or 0
	local text = string.format("Stage %d/%d · Best %s", stage, count, Times.format(num("BestTime")))
	local last = num("LastTime")
	if last and stage == count and count > 0 then
		text ..= " · Finished in " .. Times.format(last)
	end
	label.Text = text
end

for _, name in { "Stage", "StageCount", "LastTime", "BestTime" } do
	player:GetAttributeChangedSignal(name):Connect(refresh)
end
refresh()
