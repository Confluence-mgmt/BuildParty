--!strict
-- The tycoon's server logic (T-36): plots, income ticks, buying, rebirths
-- and saving. Services are passed in so specs can drive it: `save`
-- (Save.Saver), `clock` (seconds) and `plots` (the Plots folder from
-- Plot.buildAll). Main.server.luau wires the real ones.
--
-- Saved per player (version 2): { cash, owned = { id, ... }, rebirths }.
-- Player attributes the HUD reads: Cash, Income, Rebirths, Plot, SaveOk.
local Shared = game:GetService("ReplicatedStorage"):WaitForChild("Shared")
local Config = require(Shared:WaitForChild("Config"))
local Economy = require(Shared:WaitForChild("Economy"))
local Plot = require(Shared:WaitForChild("Plot"))
local Plots = require(Shared:WaitForChild("Plots"))
local Save = require(Shared:WaitForChild("Save"))

local Game = {}

export type Deps = { save: Save.Saver, clock: () -> number, plots: Instance }

type PlayerState = { player: Player, economy: Economy.State, plot: number? }

export type Tycoon = {
	join: (player: Player) -> (),
	leave: (player: Player) -> boolean,
	step: () -> number,
	buy: (player: Player, itemId: string) -> Economy.BuyResult,
	rebirth: (player: Player) -> boolean,
	plotOf: (player: Player) -> number?,
	economy: (player: Player) -> Economy.State?,
	saveAll: () -> (),
}

local RULES: Economy.Rules = {
	baseIncome = Config.BASE_INCOME,
	rebirthCost = Config.REBIRTH_COST,
	rebirthBonus = Config.REBIRTH_BONUS,
}
Game.RULES = RULES

function Game.defaults(): Save.Data
	return { cash = 0, owned = {}, rebirths = 0 }
end

-- Version 1 called cash `money`.
function Game.migrate(data: Save.Data, from: number): Save.Data
	if from == 1 then
		return { cash = data.money or 0, owned = data.owned or {}, rebirths = data.rebirths or 0 }
	end
	error("no migration from version " .. tostring(from))
end

function Game.saveOptions(): Save.Options
	return { version = Config.SAVE_VERSION, defaults = Game.defaults, migrate = Game.migrate }
end

-- Saved data -> economy state. Unknown item ids (an item removed from
-- Config) are dropped; numbers are clamped to whole, non-negative values.
function Game.fromData(data: Save.Data): Economy.State
	local s = Economy.new()
	s.cash = if type(data.cash) == "number" then math.max(0, math.floor(data.cash)) else 0
	s.rebirths = if type(data.rebirths) == "number" then math.max(0, math.floor(data.rebirths)) else 0
	if type(data.owned) == "table" then
		for _, id in data.owned do
			if type(id) == "string" and Economy.find(Config.ITEMS, id) then
				s.owned[id] = true
			end
		end
	end
	return s
end

function Game.toData(s: Economy.State): Save.Data
	local owned = {}
	for _, item in Config.ITEMS do
		if s.owned[item.id] then
			table.insert(owned, item.id)
		end
	end
	return { cash = s.cash, owned = owned, rebirths = s.rebirths }
end

function Game.new(deps: Deps): Tycoon
	local plots = Plots.new(Config.PLOTS)
	local players: { [Player]: PlayerState } = {}
	-- Players whose save is still loading. leave() during the load removes
	-- them, and join() then drops the player instead of adding a ghost.
	local joining: { [Player]: boolean } = {}
	-- True when another Player object with this UserId is in the game or
	-- joining (a quick rejoin): its session still owns the save permission.
	local function sharedUser(player: Player): boolean
		for other in players do
			if other ~= player and other.UserId == player.UserId then
				return true
			end
		end
		for other in joining do
			if other ~= player and other.UserId == player.UserId then
				return true
			end
		end
		return false
	end
	local lastTick = deps.clock()
	local t = {} :: Tycoon

	local function plotModel(index: number?): Instance?
		return if index then deps.plots:FindFirstChild("Plot" .. tostring(index)) else nil
	end

	local function show(p: PlayerState)
		local player, s = p.player, p.economy
		player:SetAttribute("Cash", s.cash)
		player:SetAttribute("Income", Economy.incomePerTick(s, Config.ITEMS, RULES))
		player:SetAttribute("Rebirths", s.rebirths)
		player:SetAttribute("RebirthCost", Economy.rebirthCost(s, RULES))
		player:SetAttribute("Plot", p.plot or 0)
		local stats = player:FindFirstChild("leaderstats")
		if stats then
			local cash = stats:FindFirstChild("Cash") :: IntValue?
			local rebirths = stats:FindFirstChild("Rebirths") :: IntValue?
			if cash then
				cash.Value = s.cash
			end
			if rebirths then
				rebirths.Value = s.rebirths
			end
		end
		local model = plotModel(p.plot)
		if model then
			Plot.show(model, player.Name, s.owned, Economy.available(s, Config.ITEMS))
		end
	end

	function t.join(player: Player)
		if players[player] or joining[player] then
			return
		end
		joining[player] = true
		local _, data = deps.save.load(player.UserId)
		if not joining[player] then
			if not sharedUser(player) then
				if not sharedUser(player) then
					deps.save.release(player.UserId)
				end
			end
			return
		end
		joining[player] = nil
		local p = { player = player, economy = Game.fromData(data), plot = Plots.claim(plots, tostring(player.UserId)) }
		players[player] = p
		local stats = Instance.new("Folder")
		stats.Name = "leaderstats"
		for _, name in { "Cash", "Rebirths" } do
			local v = Instance.new("IntValue")
			v.Name = name
			v.Value = 0
			v.Parent = stats
		end
		stats.Parent = player
		player:SetAttribute("SaveOk", deps.save.isLoaded(player.UserId))
		show(p)
	end

	function t.leave(player: Player): boolean
		local p = players[player]
		if not p then
			joining[player] = nil
			return false
		end
		players[player] = nil
		local model = plotModel(Plots.release(plots, tostring(player.UserId)))
		if model then
			Plot.show(model, nil, nil, nil)
		end
		local saved = deps.save.save(player.UserId, Game.toData(p.economy))
		deps.save.release(player.UserId)
		return saved
	end

	-- Pays every player with a plot for each whole tick since the last step; returns the ticks paid.
	function t.step(): number
		local now = deps.clock()
		local ticks = math.floor((now - lastTick) / Config.TICK)
		if ticks <= 0 then
			return 0
		end
		lastTick += ticks * Config.TICK
		for _, p in players do
			if p.plot then
				Economy.tick(p.economy, Config.ITEMS, RULES, ticks)
				show(p)
			end
		end
		return ticks
	end

	function t.buy(player: Player, itemId: string): Economy.BuyResult
		local p = players[player]
		if not p or not p.plot then
			return "unknown"
		end
		local result = Economy.buy(p.economy, Config.ITEMS, itemId)
		if result == "ok" then
			show(p)
		end
		return result
	end

	function t.rebirth(player: Player): boolean
		local p = players[player]
		if not p or not p.plot or not Economy.rebirth(p.economy, RULES) then
			return false
		end
		show(p)
		deps.save.save(player.UserId, Game.toData(p.economy))
		return true
	end

	function t.plotOf(player: Player): number?
		local p = players[player]
		return if p then p.plot else nil
	end

	function t.economy(player: Player): Economy.State?
		local p = players[player]
		return if p then p.economy else nil
	end

	function t.saveAll()
		for player, p in players do
			deps.save.save(player.UserId, Game.toData(p.economy))
		end
	end

	for i = 1, Config.PLOTS do
		local model = plotModel(i)
		if model then
			Plot.show(model, nil, nil, nil)
		end
	end
	return t
end

return Game
