--!strict
-- Client entry for the arena kit (T-36): shows the round phase, time left
-- and the last winner from the Arena folder's attributes.
local Players = game:GetService("Players")

local player = Players.LocalPlayer
local gui = Instance.new("ScreenGui")
gui.Name = "ArenaHud"
gui.ResetOnSpawn = false
local label = Instance.new("TextLabel")
label.Name = "RoundLabel"
label:SetAttribute("BPId", "arena.hud.round")
label.Size = UDim2.fromOffset(320, 40)
label.Position = UDim2.fromOffset(12, 12)
label.Parent = gui
gui.Parent = player:WaitForChild("PlayerGui")

local arena = workspace:WaitForChild("Arena")

local TEXT = {
	waiting = "Waiting for players",
	countdown = "Round %d starting",
	fighting = "Round %d · fight!",
	results = "Round %d over",
}

local function refresh()
	local phase = arena:GetAttribute("Phase")
	local roundNo = arena:GetAttribute("Round")
	local n = if typeof(roundNo) == "number" then roundNo else 0
	local text = TEXT[if typeof(phase) == "string" then phase else "waiting"] or TEXT.waiting
	if phase == "countdown" then
		n += 1
	end
	text = string.format(text, n)
	local winner = arena:GetAttribute("Winner")
	if phase == "results" then
		text ..= if typeof(winner) == "string" then " · " .. winner .. " wins" else " · no winner"
	end
	label.Text = text
end

for _, name in { "Phase", "Round", "Winner" } do
	arena:GetAttributeChangedSignal(name):Connect(refresh)
end
refresh()
