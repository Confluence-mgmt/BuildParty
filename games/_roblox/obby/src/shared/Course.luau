--!strict
-- Builds the course parts from Config (T-36). Every key part has a stable
-- name and a BPId attribute ("obby.checkpoint.3", "obby.hazard.1",
-- "obby.finish") so call-outs can point at it later.
local Config = require(script.Parent.Config)

local Course = {}

Course.FOLDER = "Course"

function Course.checkpointName(i: number): string
	return "Checkpoint" .. tostring(i)
end

function Course.build(parent: Instance): Folder
	local old = parent:FindFirstChild(Course.FOLDER)
	if old then
		old:Destroy()
	end
	local folder = Instance.new("Folder")
	folder.Name = Course.FOLDER
	folder:SetAttribute("BPId", "obby.course")
	folder:SetAttribute("BPKit", Config.KIT)
	local count = #Config.STAGES
	for i, stage in Config.STAGES do
		local part = Instance.new("Part")
		part.Name = Course.checkpointName(i)
		part.Anchored = true
		part.Size = stage.size
		part.Position = stage.position
		part.Color = if i == count
			then Color3.fromRGB(255, 196, 0)
			elseif i == 1 then Color3.fromRGB(80, 200, 120)
			else Color3.fromRGB(90, 140, 255)
		part:SetAttribute("BPId", if i == count then "obby.finish" else "obby.checkpoint." .. tostring(i))
		part:SetAttribute("Stage", i)
		part.Parent = folder
	end
	for i, hazard in Config.HAZARDS do
		local part = Instance.new("Part")
		part.Name = "Hazard" .. tostring(i)
		part.Anchored = true
		part.Size = hazard.size
		part.Position = hazard.position
		part.Color = Color3.fromRGB(230, 60, 60)
		part:SetAttribute("BPId", "obby.hazard." .. tostring(i))
		part:SetAttribute("Hazard", true)
		part.Parent = folder
	end
	folder.Parent = parent
	return folder
end

-- The position a respawning character should stand at for a stage.
function Course.spawnPosition(stage: number): Vector3
	local s = Config.STAGES[math.clamp(stage, 1, #Config.STAGES)]
	return s.position + Vector3.new(0, Config.SPAWN_HEIGHT, 0)
end

return Course
