--!strict
-- The obby's server logic (T-36), with its services passed in so specs can
-- drive it: `save` (a Save.Saver) and `clock` (seconds). Main.server.luau
-- wires it to Players, Touched and the real DataStore.
--
-- Per player: a Progress run, saved data { bestTime, finishes }, a
-- leaderstats folder (Stage, Best) and attributes the HUD reads:
-- Stage, StageCount, RunStartedAt, LastTime, BestTime, SaveOk.
local Shared = game:GetService("ReplicatedStorage"):WaitForChild("Shared")
local Config = require(Shared:WaitForChild("Config"))
local Progress = require(Shared:WaitForChild("Progress"))
local Save = require(Shared:WaitForChild("Save"))
local Sessions = require(Shared:WaitForChild("Sessions"))
local Times = require(Shared:WaitForChild("Times"))

local Game = {}

export type Deps = { save: Save.Saver, clock: () -> number }

type PlayerState = { player: Player, run: Progress.State, data: Save.Data }

export type Obby = {
	join: (player: Player) -> (),
	leave: (player: Player) -> boolean,
	touch: (player: Player, index: number) -> Progress.Result,
	respawnStage: (player: Player) -> number,
	leaderboard: () -> { Times.Entry },
	saveAll: () -> (),
	data: (player: Player) -> Save.Data?,
}

function Game.defaults(): Save.Data
	return { bestTime = nil, finishes = 0 }
end

function Game.saveOptions(): Save.Options
	return { version = Config.SAVE_VERSION, defaults = Game.defaults }
end

local function stat(folder: Instance, class: string, name: string): ValueBase
	local v = Instance.new(class) :: ValueBase
	v.Name = name
	v.Parent = folder
	return v
end

function Game.new(deps: Deps): Obby
	local players: { [Player]: PlayerState } = {}
	-- Players whose save is still loading. leave() during the load removes
	-- them, and join() then drops the player instead of adding a ghost.
	local joining: { [Player]: boolean } = {}
	-- One live session per user (T-35b): a quick rejoin waits until the old
	-- session's leave has saved, so it never loads a stale save.
	local sessions = Sessions.new()
	local count = #Config.STAGES
	local obby = {} :: Obby

	local function show(p: PlayerState)
		local player = p.player
		player:SetAttribute("Stage", p.run.stage)
		player:SetAttribute("StageCount", count)
		player:SetAttribute("RunStartedAt", p.run.startedAt)
		player:SetAttribute("BestTime", p.data.bestTime)
		local stats = player:FindFirstChild("leaderstats")
		if stats then
			local stage = stats:FindFirstChild("Stage") :: IntValue?
			local best = stats:FindFirstChild("Best") :: StringValue?
			if stage then
				stage.Value = p.run.stage
			end
			if best then
				best.Value = Times.format(p.data.bestTime)
			end
		end
	end

	-- The user's live session starts: load the save, add the player.
	local function start(player: Player)
		joining[player] = true
		local ok, data = deps.save.load(player.UserId)
		if not joining[player] then
			-- Left during the load: drop the player, let a waiting rejoin start.
			deps.save.release(player.UserId)
			sessions.finish(player.UserId, player)
			return
		end
		joining[player] = nil
		local p = { player = player, run = Progress.new(count), data = data }
		players[player] = p
		local stats = Instance.new("Folder")
		stats.Name = "leaderstats"
		stat(stats, "IntValue", "Stage")
		stat(stats, "StringValue", "Best")
		stats.Parent = player
		player:SetAttribute("SaveOk", ok)
		show(p)
	end

	function obby.touch(player: Player, index: number): Progress.Result
		local p = players[player]
		if not p then
			return "ignored"
		end
		local now = deps.clock()
		local result = Progress.touch(p.run, index, now)
		if result == "finished" then
			local t = Progress.elapsed(p.run, now)
			player:SetAttribute("LastTime", t)
			p.data.finishes += 1
			if Times.better(p.data.bestTime, t) then
				p.data.bestTime = t
			end
		end
		if result ~= "ignored" then
			show(p)
		end
		return result
	end

	function obby.respawnStage(player: Player): number
		local p = players[player]
		return if p then Progress.respawnStage(p.run) else 1
	end

	function obby.join(player: Player)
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

	function obby.leave(player: Player): boolean
		if sessions.cancel(player.UserId, player) then
			return false -- a rejoin that never started
		end
		local p = players[player]
		if not p then
			joining[player] = nil -- start() drops it when the load returns
			return false
		end
		players[player] = nil
		local saved = deps.save.save(player.UserId, p.data)
		deps.save.release(player.UserId)
		sessions.finish(player.UserId, player)
		return saved
	end

	function obby.saveAll()
		for player, p in players do
			deps.save.save(player.UserId, p.data)
		end
	end

	function obby.leaderboard(): { Times.Entry }
		local entries = {}
		for player, p in players do
			table.insert(entries, { name = player.Name, time = p.data.bestTime })
		end
		return Times.rank(entries)
	end

	function obby.data(player: Player): Save.Data?
		local p = players[player]
		return if p then p.data else nil
	end

	return obby
end

return Game
