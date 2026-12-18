--!strict
-- The obby's layout and rules (T-36). Agents change the course here: add a
-- stage to STAGES (in order; the last one is the finish) or a hazard to
-- HAZARDS. Positions are in studs.
local Config = {}

Config.KIT = "obby"
Config.SAVE_NAME = "BuildPartyObby"
Config.SAVE_VERSION = 1

export type Stage = { position: Vector3, size: Vector3 }
export type Hazard = { position: Vector3, size: Vector3 }

-- Checkpoint 1 is the start pad (touching it starts the timer); the last one is the finish.
Config.STAGES = {
	{ position = Vector3.new(0, 1, 0), size = Vector3.new(12, 1, 12) },
	{ position = Vector3.new(0, 4, -24), size = Vector3.new(8, 1, 8) },
	{ position = Vector3.new(14, 8, -44), size = Vector3.new(6, 1, 6) },
	{ position = Vector3.new(0, 12, -64), size = Vector3.new(6, 1, 6) },
	{ position = Vector3.new(-14, 16, -84), size = Vector3.new(6, 1, 6) },
	{ position = Vector3.new(0, 20, -108), size = Vector3.new(12, 1, 12) },
} :: { Stage }

-- Parts that send a player back to their last checkpoint.
Config.HAZARDS = {
	{ position = Vector3.new(0, -10, -54), size = Vector3.new(80, 1, 140) },
	{ position = Vector3.new(7, 8.5, -44), size = Vector3.new(1, 2, 6) },
} :: { Hazard }

-- Studs above a checkpoint where a respawning character appears.
Config.SPAWN_HEIGHT = 4

return Config
