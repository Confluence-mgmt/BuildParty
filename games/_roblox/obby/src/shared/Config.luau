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
-- Every jump must stay inside MAX_GAP and MAX_RISE (a spec checks), so the
-- course can be finished with default Roblox movement (WalkSpeed 16,
-- JumpHeight 7.2: about 8 studs of reach on the flat).
Config.STAGES = {
	{ position = Vector3.new(0, 1, 0), size = Vector3.new(12, 1, 12) },
	{ position = Vector3.new(0, 2, -14), size = Vector3.new(6, 1, 6) },
	{ position = Vector3.new(6, 3, -25), size = Vector3.new(6, 1, 6) },
	{ position = Vector3.new(0, 5, -36), size = Vector3.new(6, 1, 6) },
	{ position = Vector3.new(-6, 6, -47), size = Vector3.new(6, 1, 6) },
	{ position = Vector3.new(0, 7, -61), size = Vector3.new(12, 1, 12) },
} :: { Stage }

-- The longest jump (edge to edge, in the XZ plane) and the highest climb
-- (top to top) allowed between two stages in a row.
Config.MAX_GAP = 6
Config.MAX_RISE = 2

-- Parts that send a player back to their last checkpoint: a floor under
-- the course and a block on stage 4, inside the pad (clear of the edges
-- players land on and jump from).
Config.HAZARDS = {
	{ position = Vector3.new(0, -10, -30), size = Vector3.new(80, 1, 110) },
	{ position = Vector3.new(2, 6, -36), size = Vector3.new(2, 1, 2) },
} :: { Hazard }

-- Studs above a checkpoint where a respawning character appears.
Config.SPAWN_HEIGHT = 4

return Config
