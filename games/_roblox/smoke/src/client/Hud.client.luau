--!strict
-- Client entry: show the score from the pickup's Points attribute.
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Score = require(ReplicatedStorage.Shared.Score)

local player = Players.LocalPlayer
local gui = Instance.new("ScreenGui")
gui.Name = "SmokeHud"
local label = Instance.new("TextLabel")
label.Name = "ScoreLabel"
label.Size = UDim2.fromOffset(200, 40)
label.Text = Score.label(0)
label.Parent = gui
gui.Parent = player:WaitForChild("PlayerGui")

local pickup = workspace:WaitForChild("SmokePickup")
pickup:GetAttributeChangedSignal("Points"):Connect(function()
	local points = pickup:GetAttribute("Points")
	label.Text = Score.label(if typeof(points) == "number" then points else 0)
end)
