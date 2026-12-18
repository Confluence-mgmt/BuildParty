--!strict
-- The tycoon's economy and layout (T-36). Agents add an item to ITEMS (in
-- buying order; `requires` names an earlier item) and tune the numbers.
local Config = {}

Config.KIT = "tycoon"
Config.SAVE_NAME = "BuildPartyTycoon"
-- Version 2 renamed `money` to `cash` (see Game.migrate): the pattern for a
-- save change.
Config.SAVE_VERSION = 2

export type Item = { id: string, name: string, cost: number, income: number, requires: string? }

-- Cash per tick with nothing bought, and seconds per tick.
Config.BASE_INCOME = 1
Config.TICK = 1

Config.ITEMS = {
	{ id = "dropper1", name = "Dropper", cost = 25, income = 2 },
	{ id = "dropper2", name = "Second dropper", cost = 100, income = 5, requires = "dropper1" },
	{ id = "conveyor", name = "Conveyor", cost = 300, income = 12, requires = "dropper2" },
	{ id = "upgrader", name = "Upgrader", cost = 900, income = 30, requires = "conveyor" },
	{ id = "walls", name = "Walls", cost = 400, income = 0, requires = "dropper2" },
} :: { Item }

-- Rebirth: costs REBIRTH_COST * 2^rebirths, resets cash and items, and
-- raises income by REBIRTH_BONUS per rebirth.
Config.REBIRTH_COST = 2000
Config.REBIRTH_BONUS = 0.5

-- One plot per player (a party is at most 6), in a row along X.
Config.PLOTS = 6
Config.PLOT_SPACING = 70
Config.PLOT_SIZE = Vector3.new(60, 1, 60)

return Config
