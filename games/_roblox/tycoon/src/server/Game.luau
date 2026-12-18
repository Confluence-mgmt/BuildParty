--!strict
-- The tycoon's server logic (T-36): plots, income ticks, buying, rebirths
-- and saving. Services are passed in so specs can drive it: `save`
-- (Save.Saver), `clock` (seconds), `plots` (the Plots folder from
-- Plot.buildAll) and, optionally, `joined(player)`, called when a join
-- completes or a waiting player gets a plot (Main moves the character
-- there). Main.server.luau wires the real ones.
--
-- One live session per user (T-35b, Sessions.luau): a quick rejoin waits
-- until the old session's leave has saved, so it never loads a stale save
-- or shares the old session's plot.
--
-- Saved per player (version 2): { cash, owned = { id, ... }, rebirths }.
-- Player attributes the HUD reads: Cash, Income, Rebirths, Plot, SaveOk.
local Shared = game:GetService("ReplicatedStorage"):WaitForChild("Shared")
local Config = require(Shared:WaitForChild("Config"))
local Economy = require(Shared:WaitForChild("Economy"))
local Plot = require(Shared:WaitForChild("Plot"))
local Plots = require(Shared:WaitForChild("Plots"))
local Save = require(Shared:WaitForChild("Save"))
local Sessions = require(Shared:WaitForChild("Sessions"))

local Game = {}

export type Deps = { save: Save.Saver, clock: () -> number, plots: Instance, joined: ((player: Player) -> ())? }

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
	local sessions = Sessions.new()
	-- Players in the game without a plot (all were taken), in join order:
	-- a freed plot goes to the first one.
	local unplotted: { Player } = {}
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

	local function joined(player: Player)
		if deps.joined then
			deps.joined(player)
		end
	end

	-- The user's live session starts: load the save, claim a plot.
	local function start(player: Player)
		joining[player] = true
		local _, data = deps.save.load(player.UserId)
		if not joining[player] then
			-- Left during the load: drop the player, let a waiting rejoin start.
			deps.save.release(player.UserId)
			sessions.finish(player.UserId, player)
			return
		end
		joining[player] = nil
		local p = { player = player, economy = Game.fromData(data), plot = Plots.claim(plots, tostring(player.UserId)) }
		players[player] = p
		if not p.plot then
			table.insert(unplotted, player)
		end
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
		joined(player)
	end

	function t.join(player: Player)
		if players[player] or joining[player] then
			return
		end
		sessions.enter(player.UserId, player, function()
			local ok, err = pcall(start, player)
			if not ok then
				-- A join that broke before the player was added must not hold
				-- the user's session, or every later rejoin would wait forever.
				warn("join failed for " .. player.Name .. ": " .. tostring(err))
				joining[player] = nil
				if not players[player] then
					deps.save.release(player.UserId)
					sessions.finish(player.UserId, player)
				end
			end
		end)
	end

	function t.leave(player: Player): boolean
		if sessions.cancel(player.UserId, player) then
			return false -- a rejoin that never started
		end
		local p = players[player]
		if not p then
			joining[player] = nil -- start() drops it when the load returns
			return false
		end
		players[player] = nil
		local i = table.find(unplotted, player)
		if i then
			table.remove(unplotted, i)
		end
		local freed = Plots.release(plots, tostring(player.UserId))
		local model = plotModel(freed)
		if model then
			Plot.show(model, nil, nil, nil)
		end
		local heir = if freed then table.remove(unplotted, 1) else nil
		local hp = if heir then players[heir] else nil
		if heir and hp then
			hp.plot = Plots.claim(plots, tostring(heir.UserId))
			show(hp)
			joined(heir)
		end
		local saved = deps.save.save(player.UserId, Game.toData(p.economy))
		deps.save.release(player.UserId)
		sessions.finish(player.UserId, player)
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
