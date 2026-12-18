-- The arena server logic with a fake clock, fake teleports and the fake store.
local function setup()
	local place = rbx.place()
	local Game = place.require("src/server/Game.luau")
	local Save = place.require("src/shared/Save.luau")
	local MemoryStore = place.require("src/shared/MemoryStore.luau")
	local Arena = place.require("src/shared/Arena.luau")
	local Config = place.require("src/shared/Config.luau")
	local store = MemoryStore.new()
	local now = { t = 0 }
	local moves = {}
	local opts = Game.saveOptions()
	opts.wait = function() end
	local folder = Arena.build(place.game.Workspace)
	local g = Game.new({
		save = Save.new(store, opts),
		clock = function()
			return now.t
		end,
		arena = folder,
		teleport = function(p, pos)
			moves[p.Name] = pos
		end,
	})
	return { g = g, store = store, now = now, moves = moves, folder = folder, Arena = Arena, Config = Config }
end

local function player(name, id)
	local p = Instance.new("Player")
	p.Name = name
	p.UserId = id
	return p
end

-- Joins players and runs the clock to the start of a round.
local function startRound(t, ...)
	for _, p in { ... } do
		t.g.join(p)
	end
	t.g.step()
	t.now.t += t.Config.COUNTDOWN
	expect(t.g.step()).toBe("start")
end

-- Hits the victim until knocked out, stepping the clock past the cooldown.
local function knock(t, attacker, victim)
	t.now.t += t.Config.COOLDOWN + 0.01
	expect(t.g.hit(attacker, victim, 3)).toBe(t.Config.DAMAGE)
	t.g.knockout(victim)
end

describe("arena game", function()
	it("starts a round with two players and sends them to spawn pads", function()
		local t = setup()
		local ana, ben = player("ana", 1), player("ben", 2)
		t.g.join(ana)
		expect(t.g.step()).toBeNil()
		t.g.join(ben)
		expect(t.g.step()).toBe("countdown")
		expect(t.folder:GetAttribute("Phase")).toBe("countdown")
		t.now.t = t.Config.COUNTDOWN
		expect(t.g.step()).toBe("start")
		expect(t.folder:GetAttribute("Phase")).toBe("fighting")
		expect(t.folder:GetAttribute("Round")).toBe(1)
		expect(t.moves.ana).toEqual(t.Arena.spawnFor(1))
		expect(t.moves.ben).toEqual(t.Arena.spawnFor(2))
		expect(t.g.respawnPosition(ben)).toEqual(t.Arena.spawnFor(2))
	end)

	it("only lets hits land mid-round, in range and off cooldown", function()
		local t = setup()
		local ana, ben = player("ana", 1), player("ben", 2)
		t.g.join(ana)
		t.g.join(ben)
		expect(t.g.hit(ana, ben, 2)).toBe(0) -- waiting
		t.g.step()
		t.now.t += t.Config.COUNTDOWN
		t.g.step()
		expect(t.g.hit(ana, ben, t.Config.RANGE + 1)).toBe(0)
		expect(t.g.hit(ana, ben, 2)).toBe(t.Config.DAMAGE)
		expect(t.g.hit(ana, ben, 2)).toBe(0) -- cooldown
		expect(t.g.hit(ana, ana, 0)).toBe(0)
		t.now.t += t.Config.COOLDOWN + 0.01
		expect(t.g.hit(ana, ben, 2)).toBe(t.Config.DAMAGE)
	end)

	it("credits the kill to the last hitter and an assist to the others", function()
		local t = setup()
		local ana, ben, cy = player("ana", 1), player("ben", 2), player("cy", 3)
		startRound(t, ana, ben, cy)
		t.now.t += 1
		t.g.hit(cy, ben, 2)
		t.now.t += 1
		t.g.hit(ana, ben, 2)
		t.g.knockout(ben)
		local b = t.g.board().entries
		expect(b["1"].kills).toBe(1)
		expect(b["3"].assists).toBe(1)
		expect(b["2"].deaths).toBe(1)
		expect(ana.leaderstats.Kills.Value).toBe(1)
	end)

	it("gives no kill for an old hit outside the window", function()
		local t = setup()
		local ana, ben = player("ana", 1), player("ben", 2)
		startRound(t, ana, ben)
		t.now.t += 1
		t.g.hit(ana, ben, 2)
		t.now.t += 30
		t.g.knockout(ben)
		expect(t.g.board().entries["1"].kills).toBe(0)
		expect(t.g.board().entries["2"].deaths).toBe(1)
	end)

	it("ends on the kill target, names the winner and saves career stats", function()
		local t = setup()
		local ana, ben = player("ana", 1), player("ben", 2)
		startRound(t, ana, ben)
		for _ = 1, t.Config.KILL_TARGET do
			knock(t, ana, ben)
		end
		expect(t.g.step()).toBe("finish")
		expect(t.folder:GetAttribute("Reason")).toBe("target")
		expect(t.folder:GetAttribute("Winner")).toBe("ana")
		expect(ana.leaderstats.Wins.Value).toBe(1)
		expect(t.store.data["player_1"].data).toEqual({ wins = 1, kills = t.Config.KILL_TARGET, rounds = 1 })
		expect(t.store.data["player_2"].data).toEqual({ wins = 0, kills = 0, rounds = 1 })
		-- Knockouts in the results phase do not count.
		t.g.knockout(ben)
		expect(t.g.board().entries["2"].deaths).toBe(t.Config.KILL_TARGET)
		t.now.t += t.Config.RESULTS_LENGTH
		expect(t.g.step()).toBe("reset")
		expect(t.moves.ana).toEqual(t.Arena.lobby())
		expect(t.g.respawnPosition(ana)).toEqual(t.Arena.lobby())
	end)

	it("ends on the time limit with no winner when nobody scored", function()
		local t = setup()
		local ana, ben = player("ana", 1), player("ben", 2)
		startRound(t, ana, ben)
		t.now.t += t.Config.ROUND_LENGTH
		expect(t.g.step()).toBe("finish")
		expect(t.folder:GetAttribute("Reason")).toBe("time")
		expect(t.folder:GetAttribute("Winner")).toBeNil()
	end)

	it("resets the board for the next round and keeps career wins", function()
		local t = setup()
		local ana, ben = player("ana", 1), player("ben", 2)
		startRound(t, ana, ben)
		knock(t, ben, ana)
		t.now.t += t.Config.ROUND_LENGTH
		t.g.step()
		t.now.t += t.Config.RESULTS_LENGTH
		t.g.step()
		t.g.step()
		t.now.t += t.Config.COUNTDOWN
		expect(t.g.step()).toBe("start")
		expect(t.g.board().entries["2"].kills).toBe(0)
		expect(ben.leaderstats.Kills.Value).toBe(0)
		expect(ben.leaderstats.Wins.Value).toBe(1)
		expect(t.folder:GetAttribute("Round")).toBe(2)
	end)

	it("ends the round when a player leaves mid-round and saves the leaver", function()
		local t = setup()
		t.store.data["player_2"] = { v = 1, data = { wins = 4, kills = 20, rounds = 9 } }
		local ana, ben = player("ana", 1), player("ben", 2)
		startRound(t, ana, ben)
		expect(t.g.leave(ben)).toBe(true)
		expect(t.store.data["player_2"].data.wins).toBe(4)
		expect(t.g.step()).toBe("finish")
		expect(t.folder:GetAttribute("Reason")).toBe("players")
	end)

	it("never overwrites a save that failed to load", function()
		local t = setup()
		t.store.data["player_1"] = { v = 1, data = { wins = 7, kills = 70, rounds = 30 } }
		t.store:failNext(10)
		local ana, ben = player("ana", 1), player("ben", 2)
		t.g.join(ana)
		expect(ana:GetAttribute("SaveOk")).toBe(false)
		startRound(t, ben)
		knock(t, ana, ben)
		t.now.t += t.Config.ROUND_LENGTH
		t.g.step()
		expect(t.g.leave(ana)).toBe(false)
		expect(t.store.data["player_1"].data).toEqual({ wins = 7, kills = 70, rounds = 30 })
	end)

	it("drops a player who leaves while their save is loading", function()
		local t = setup()
		local ana = player("ana", 1)
		local get = t.store.GetAsync
		t.store.GetAsync = function(self, key)
			t.g.leave(ana)
			return get(self, key)
		end
		t.g.join(ana)
		t.store.GetAsync = get
		expect(ana:FindFirstChild("leaderstats")).toBeNil()
		expect(t.g.board().entries["1"]).toBeNil()
		t.g.join(player("ben", 2))
		expect(t.g.step()).toBeNil() -- one real player: no countdown
	end)

	it("keeps a quick rejoin's save when the old session's load finishes late", function()
		local t = setup()
		local old, new = player("ana", 1), player("ana", 1)
		local get = t.store.GetAsync
		local once = true
		t.store.GetAsync = function(self, key)
			if once then
				once = false
				t.g.leave(old)
				t.g.join(new)
			end
			return get(self, key)
		end
		t.g.join(old)
		t.store.GetAsync = get
		expect(old:FindFirstChild("leaderstats")).toBeNil()
		expect(new:GetAttribute("SaveOk")).toBe(true)
		expect(t.g.leave(new)).toBe(true)
		expect(t.store.data["player_1"]).toBeTruthy()
	end)

	it("keeps a rejoin's save when the old session's final save finishes late", function()
		local t = setup()
		local old, new = player("ana", 1), player("ana", 1)
		t.g.join(old)
		t.g.data(old).wins = 3
		local update = t.store.UpdateAsync
		local once = true
		t.store.UpdateAsync = function(self, key, fn)
			if once then
				once = false
				t.g.join(new)
			end
			return update(self, key, fn)
		end
		expect(t.g.leave(old)).toBe(true)
		t.store.UpdateAsync = update
		expect(new:GetAttribute("SaveOk")).toBe(true)
		-- T-35b: the rejoin loaded the final save, and its own leave keeps it.
		expect(t.g.data(new).wins).toBe(3)
		expect(t.g.leave(new)).toBe(true)
		expect(t.store.data["player_1"].data.wins).toBe(3)
	end)
end)

-- T-35b regressions (spot-check of PR 100): one live session per user.
describe("arena rejoin", function()
	it("keeps the rejoin's board entry when the old session leaves after it joined", function()
		local t = setup()
		local old, new = player("ana", 1), player("ana", 1)
		t.g.join(old)
		t.g.join(new)
		expect(new:FindFirstChild("leaderstats")).toBeNil()
		t.g.leave(old)
		expect(t.g.board().entries["1"]).toBeTruthy()
		expect(new:FindFirstChild("leaderstats")).toBeTruthy()
		expect(t.g.data(new)).toBeTruthy()
		-- Two real players start a countdown: the rejoin counts once.
		t.g.join(player("ben", 2))
		expect(t.g.step()).toBe("countdown")
	end)

	it("keeps the old session's final save when the rejoin lands during it", function()
		local t = setup()
		local old, new = player("ana", 1), player("ana", 1)
		t.g.join(old)
		t.g.data(old).wins = 3
		t.g.data(old).kills = 7
		local update = t.store.UpdateAsync
		local once = true
		t.store.UpdateAsync = function(self, key, fn)
			if once then
				once = false
				t.g.join(new)
				expect(t.g.data(new)).toBeNil()
			end
			return update(self, key, fn)
		end
		t.g.leave(old)
		t.store.UpdateAsync = update
		expect(t.g.data(new).wins).toBe(3)
		t.g.leave(new)
		expect(t.store.data["player_1"].data.wins).toBe(3)
		expect(t.store.data["player_1"].data.kills).toBe(7)
	end)

	it("never loads a held rejoin that leaves first", function()
		local t = setup()
		local old, new = player("ana", 1), player("ana", 1)
		t.g.join(old)
		t.g.join(new)
		expect(t.g.leave(new)).toBe(false)
		t.g.leave(old)
		expect(t.g.data(new)).toBeNil()
		expect(t.g.board().entries["1"]).toBeNil()
	end)
end)
