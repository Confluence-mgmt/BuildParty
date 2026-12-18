--!strict
-- The arena's server logic (T-36): rounds, score, the starter weapon's
-- rules and saving. Services are passed in so specs can drive it:
-- `save` (Save.Saver), `clock` (seconds), `arena` (the Arena folder) and
-- `teleport(player, position)`. Main.server.luau wires the real ones.
--
-- Saved per player: { wins, kills, rounds }. The Arena folder carries the
-- round attributes clients read: Phase, Round, EndsAt, Winner, Reason.
local Shared = game:GetService("ReplicatedStorage"):WaitForChild("Shared")
local Arena = require(Shared:WaitForChild("Arena"))
local Combat = require(Shared:WaitForChild("Combat"))
local Config = require(Shared:WaitForChild("Config"))
local Round = require(Shared:WaitForChild("Round"))
local Save = require(Shared:WaitForChild("Save"))
local Sessions = require(Shared:WaitForChild("Sessions"))
local Score = require(Shared:WaitForChild("Score"))

local Game = {}

-- Seconds a hit still counts towards a knockout (kill or assist).
Game.ASSIST_WINDOW = 10

export type Deps = {
	save: Save.Saver,
	clock: () -> number,
	arena: Instance,
	teleport: (player: Player, position: Vector3) -> (),
}

type PlayerState = { player: Player, data: Save.Data, lastSwing: number?, hitsOn: { [string]: number } }

export type ArenaGame = {
	join: (player: Player) -> (),
	leave: (player: Player) -> boolean,
	step: () -> Round.Event?,
	hit: (attacker: Player, victim: Player, distance: number) -> number,
	knockout: (victim: Player) -> (),
	respawnPosition: (player: Player) -> Vector3,
	phase: () -> Round.Phase,
	board: () -> Score.Board,
	data: (player: Player) -> Save.Data?,
	saveAll: () -> (),
}

function Game.defaults(): Save.Data
	return { wins = 0, kills = 0, rounds = 0 }
end

function Game.saveOptions(): Save.Options
	return { version = Config.SAVE_VERSION, defaults = Game.defaults }
end

local function idOf(player: Player): string
	return tostring(player.UserId)
end

function Game.new(deps: Deps): ArenaGame
	local round = Round.new({
		minPlayers = Config.MIN_PLAYERS,
		countdown = Config.COUNTDOWN,
		roundLength = Config.ROUND_LENGTH,
		resultsLength = Config.RESULTS_LENGTH,
		killTarget = Config.KILL_TARGET,
	})
	local board = Score.new(Config.KILL_POINTS, Config.ASSIST_POINTS)
	local players: { [Player]: PlayerState } = {}
	-- Players whose save is still loading. leave() during the load removes
	-- them, and join() then drops the player instead of adding a ghost.
	local joining: { [Player]: boolean } = {}
	-- One live session per user (T-35b): a quick rejoin waits until the old
	-- session's leave has saved, so it never loads a stale save.
	local sessions = Sessions.new()
	local count = 0
	local g = {} :: ArenaGame

	local function setStat(player: Player, name: string, value: number)
		local stats = player:FindFirstChild("leaderstats")
		local v = stats and stats:FindFirstChild(name) :: IntValue?
		if v then
			v.Value = value
		end
	end

	local function showPlayer(p: PlayerState)
		local e = board.entries[idOf(p.player)]
		setStat(p.player, "Kills", if e then e.kills else 0)
		setStat(p.player, "Wins", p.data.wins)
	end

	local function showRound()
		deps.arena:SetAttribute("Phase", round.phase)
		deps.arena:SetAttribute("Round", round.round)
		deps.arena:SetAttribute("EndsAt", round.endsAt)
		deps.arena:SetAttribute("Reason", round.reason)
	end

	-- Players in a stable order (by UserId), for spawn pads.
	local function ordered(): { PlayerState }
		local list = {}
		for _, p in players do
			table.insert(list, p)
		end
		table.sort(list, function(a: PlayerState, b: PlayerState): boolean
			return a.player.UserId < b.player.UserId
		end)
		return list
	end

	-- The user's live session starts: load the save, add the player.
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
		local p: PlayerState = { player = player, data = data, lastSwing = nil, hitsOn = {} }
		players[player] = p
		count += 1
		Score.add(board, idOf(player), player.Name)
		local stats = Instance.new("Folder")
		stats.Name = "leaderstats"
		for _, name in { "Kills", "Wins" } do
			local v = Instance.new("IntValue")
			v.Name = name
			v.Value = 0
			v.Parent = stats
		end
		stats.Parent = player
		player:SetAttribute("SaveOk", deps.save.isLoaded(player.UserId))
		showPlayer(p)
	end

	function g.join(player: Player)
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

	function g.leave(player: Player): boolean
		if sessions.cancel(player.UserId, player) then
			return false -- a rejoin that never started
		end
		local p = players[player]
		if not p then
			joining[player] = nil -- start() drops it when the load returns
			return false
		end
		players[player] = nil
		count -= 1
		Score.remove(board, idOf(player))
		for _, other in players do
			other.hitsOn[idOf(player)] = nil
		end
		local saved = deps.save.save(player.UserId, p.data)
		deps.save.release(player.UserId)
		sessions.finish(player.UserId, player)
		return saved
	end

	local function finishRound()
		local winner = Score.winner(board)
		deps.arena:SetAttribute("Winner", if winner then winner.name else nil)
		for _, p in ordered() do
			local e = board.entries[idOf(p.player)]
			p.data.rounds += 1
			p.data.kills += if e then e.kills else 0
			if winner and winner.id == idOf(p.player) then
				p.data.wins += 1
			end
			showPlayer(p)
			deps.save.save(p.player.UserId, p.data)
		end
	end

	function g.step(): Round.Event?
		local now = deps.clock()
		local event = Round.step(round, now, { players = count, topScore = Score.topKills(board) })
		if event == "start" then
			Score.reset(board)
			deps.arena:SetAttribute("Winner", nil)
			for i, p in ordered() do
				p.hitsOn = {}
				p.lastSwing = nil
				showPlayer(p)
				deps.teleport(p.player, Arena.spawnFor(i))
			end
		elseif event == "finish" then
			finishRound()
		elseif event == "reset" then
			for _, p in ordered() do
				deps.teleport(p.player, Arena.lobby())
			end
		end
		if event then
			showRound()
		end
		return event
	end

	-- The damage the attacker's swing does to the victim (0: no hit).
	function g.hit(attacker: Player, victim: Player, distance: number): number
		local a, v = players[attacker], players[victim]
		if not a or not v or attacker == victim or round.phase ~= "fighting" then
			return 0
		end
		local now = deps.clock()
		if not Combat.ready(a.lastSwing, now, Config.COOLDOWN) or not Combat.inRange(distance, Config.RANGE) then
			return 0
		end
		a.lastSwing = now
		v.hitsOn[idOf(attacker)] = now
		return Config.DAMAGE
	end

	-- A player was knocked out: the most recent hitter in the window gets
	-- the kill, the other recent hitters assists. Counts only mid-round.
	function g.knockout(victim: Player)
		local v = players[victim]
		if not v then
			return
		end
		local hits = v.hitsOn
		v.hitsOn = {}
		if round.phase ~= "fighting" then
			return
		end
		local now = deps.clock()
		local killer: string?, latest = nil, -math.huge
		for id, t in hits do
			-- Ties (same time) go to the lower id, so the result never depends on table order.
			if now - t <= Game.ASSIST_WINDOW and (t > latest or (t == latest and killer ~= nil and id < killer)) then
				killer, latest = id, t
			end
		end
		Score.knockout(board, idOf(victim), killer, Combat.assisters(hits, killer, now, Game.ASSIST_WINDOW))
		for _, p in players do
			showPlayer(p)
		end
	end

	function g.respawnPosition(player: Player): Vector3
		if round.phase ~= "fighting" then
			return Arena.lobby()
		end
		for i, p in ordered() do
			if p.player == player then
				return Arena.spawnFor(i)
			end
		end
		return Arena.lobby()
	end

	function g.phase(): Round.Phase
		return round.phase
	end

	function g.board(): Score.Board
		return board
	end

	function g.data(player: Player): Save.Data?
		local p = players[player]
		return if p then p.data else nil
	end

	function g.saveAll()
		for player, p in players do
			deps.save.save(player.UserId, p.data)
		end
	end

	showRound()
	return g
end

return Game
