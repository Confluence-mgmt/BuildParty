--!strict
-- The arena's rules and layout (T-36). Agents tune a round here.
local Config = {}

Config.KIT = "arena"
Config.SAVE_NAME = "BuildPartyArena"
Config.SAVE_VERSION = 1

-- Round state machine timings, in seconds.
Config.MIN_PLAYERS = 2
Config.COUNTDOWN = 10
Config.ROUND_LENGTH = 180
Config.RESULTS_LENGTH = 8
-- A round also ends when someone reaches this many kills.
Config.KILL_TARGET = 10

-- Points.
Config.KILL_POINTS = 100
Config.ASSIST_POINTS = 50

-- The starter weapon (a melee bonk).
Config.DAMAGE = 34
Config.RANGE = 7
Config.COOLDOWN = 0.6

-- Layout: a square floor, spawn pads around it and a lobby pad above.
Config.FLOOR_SIZE = Vector3.new(120, 2, 120)
Config.LOBBY_POSITION = Vector3.new(0, 60, 0)
Config.SPAWNS = {
	Vector3.new(-45, 2, -45),
	Vector3.new(45, 2, -45),
	Vector3.new(-45, 2, 45),
	Vector3.new(45, 2, 45),
	Vector3.new(0, 2, -50),
	Vector3.new(0, 2, 50),
} :: { Vector3 }

return Config
