-- The obby server logic with a fake clock and the fake store.
local function setup()
	local place = rbx.place()
	local Game = place.require("src/server/Game.luau")
	local Save = place.require("src/shared/Save.luau")
	local MemoryStore = place.require("src/shared/MemoryStore.luau")
	local Config = place.require("src/shared/Config.luau")
	local store = MemoryStore.new()
	local now = { t = 0 }
	local opts = Game.saveOptions()
	opts.wait = function() end
	local obby = Game.new({
		save = Save.new(store, opts),
		clock = function()
			return now.t
		end,
	})
	return { obby = obby, store = store, now = now, n = #Config.STAGES, Game = Game, Save = Save, opts = opts }
end

local function player(name, id)
	local p = Instance.new("Player")
	p.Name = name
	p.UserId = id
	return p
end

local function run(t, p, times)
	for i = 1, t.n do
		t.now.t = times[i] or t.now.t
		t.obby.touch(p, i)
	end
end

describe("obby game", function()
	it("gives a joining player leaderstats and HUD attributes", function()
		local t = setup()
		local ana = player("ana", 1)
		t.obby.join(ana)
		expect(ana.leaderstats.Stage.Value).toBe(0)
		expect(ana.leaderstats.Best.Value).toBe("--:--.--")
		expect(ana:GetAttribute("StageCount")).toBe(t.n)
		expect(ana:GetAttribute("SaveOk")).toBe(true)
	end)

	it("times a full run, keeps the best and saves it on leave", function()
		local t = setup()
		local ana = player("ana", 1)
		t.obby.join(ana)
		local times = {}
		for i = 1, t.n do
			times[i] = 10 + i * 2
		end
		run(t, ana, times)
		local first = (10 + t.n * 2) - 12
		expect(ana:GetAttribute("LastTime")).toBe(first)
		expect(ana:GetAttribute("BestTime")).toBe(first)
		expect(ana.leaderstats.Stage.Value).toBe(t.n)
		-- A slower second run keeps the best.
		for i = 1, t.n do
			times[i] = 100 + i * 5
		end
		run(t, ana, times)
		expect(ana:GetAttribute("LastTime")).toBe((t.n - 1) * 5)
		expect(ana:GetAttribute("BestTime")).toBe(first)
		expect(t.obby.leave(ana)).toBe(true)
		expect(t.store.data["player_1"].data).toEqual({ bestTime = first, finishes = 2 })
	end)

	it("loads the saved best on the next visit", function()
		local t = setup()
		t.store.data["player_2"] = { v = 1, data = { bestTime = 33.5, finishes = 4 } }
		local ben = player("ben", 2)
		t.obby.join(ben)
		expect(ben:GetAttribute("BestTime")).toBe(33.5)
		expect(ben.leaderstats.Best.Value).toBe("0:33.50")
	end)

	it("plays on defaults after a failed load and does not overwrite the save", function()
		local t = setup()
		t.store.data["player_3"] = { v = 1, data = { bestTime = 20, finishes = 9 } }
		t.store:failNext(10)
		local cy = player("cy", 3)
		t.obby.join(cy)
		expect(cy:GetAttribute("SaveOk")).toBe(false)
		run(t, cy, {})
		expect(t.obby.leave(cy)).toBe(false)
		expect(t.store.data["player_3"].data).toEqual({ bestTime = 20, finishes = 9 })
	end)

	it("respawns each player at their own last checkpoint", function()
		local t = setup()
		local ana, ben = player("ana", 1), player("ben", 2)
		t.obby.join(ana)
		t.obby.join(ben)
		t.obby.touch(ana, 1)
		t.obby.touch(ana, 2)
		t.obby.touch(ana, 3)
		t.obby.touch(ben, 1)
		expect(t.obby.respawnStage(ana)).toBe(3)
		expect(t.obby.respawnStage(ben)).toBe(1)
		expect(t.obby.touch(ben, 3)).toBe("ignored")
	end)

	it("ranks the players in the server by best time", function()
		local t = setup()
		t.store.data["player_1"] = { v = 1, data = { bestTime = 50, finishes = 1 } }
		t.store.data["player_2"] = { v = 1, data = { bestTime = 40, finishes = 1 } }
		t.obby.join(player("ana", 1))
		t.obby.join(player("ben", 2))
		t.obby.join(player("cy", 3))
		local names = {}
		for _, e in t.obby.leaderboard() do
			table.insert(names, e.name)
		end
		expect(names).toEqual({ "ben", "ana", "cy" })
	end)

	it("ignores touches from a player who has not joined", function()
		local t = setup()
		expect(t.obby.touch(player("x", 9), 1)).toBe("ignored")
		expect(t.obby.leave(player("x", 9))).toBe(false)
	end)

	it("drops a player who leaves while their save is loading", function()
		local t = setup()
		local ana = player("ana", 1)
		local get = t.store.GetAsync
		t.store.GetAsync = function(self, key)
			t.obby.leave(ana)
			return get(self, key)
		end
		t.obby.join(ana)
		t.store.GetAsync = get
		expect(ana:FindFirstChild("leaderstats")).toBeNil()
		expect(#t.obby.leaderboard()).toBe(0)
		expect(t.obby.touch(ana, 1)).toBe("ignored")
		-- A later visit joins normally.
		t.obby.join(ana)
		expect(ana:GetAttribute("SaveOk")).toBe(true)
	end)

	it("keeps a quick rejoin's save when the old session's load finishes late", function()
		local t = setup()
		local old, new = player("ana", 1), player("ana", 1)
		local get = t.store.GetAsync
		local once = true
		t.store.GetAsync = function(self, key)
			if once then
				once = false
				t.obby.leave(old)
				t.obby.join(new)
			end
			return get(self, key)
		end
		t.obby.join(old)
		t.store.GetAsync = get
		expect(old:FindFirstChild("leaderstats")).toBeNil()
		expect(new:GetAttribute("SaveOk")).toBe(true)
		expect(t.obby.leave(new)).toBe(true)
		expect(t.store.data["player_1"]).toBeTruthy()
	end)

	it("keeps a rejoin's save when the old session's final save finishes late", function()
		local t = setup()
		local old, new = player("ana", 1), player("ana", 1)
		t.obby.join(old)
		t.obby.data(old).bestTime = 42
		local update = t.store.UpdateAsync
		local once = true
		t.store.UpdateAsync = function(self, key, fn)
			if once then
				once = false
				t.obby.join(new)
			end
			return update(self, key, fn)
		end
		expect(t.obby.leave(old)).toBe(true)
		t.store.UpdateAsync = update
		expect(new:GetAttribute("SaveOk")).toBe(true)
		-- T-35b: the rejoin loaded the final save, and its own leave keeps it.
		expect(t.obby.data(new).bestTime).toBe(42)
		expect(t.obby.leave(new)).toBe(true)
		expect(t.store.data["player_1"].data.bestTime).toBe(42)
	end)
end)

-- T-35b regressions (spot-check of PR 100): one live session per user.
describe("obby rejoin", function()
	it("holds an overlapping rejoin until the old session's leave has saved", function()
		local t = setup()
		local old, new = player("ana", 1), player("ana", 1)
		t.obby.join(old)
		t.obby.data(old).bestTime = 42
		t.obby.data(old).finishes = 2
		t.obby.join(new)
		expect(t.obby.data(new)).toBeNil()
		expect(t.obby.touch(new, 1)).toBe("ignored")
		t.obby.leave(old)
		expect(t.obby.data(new).bestTime).toBe(42)
		t.obby.leave(new)
		expect(t.store.data["player_1"].data.bestTime).toBe(42)
		expect(t.store.data["player_1"].data.finishes).toBe(2)
	end)

	it("never loads a held rejoin that leaves first", function()
		local t = setup()
		local old, new = player("ana", 1), player("ana", 1)
		t.obby.join(old)
		t.obby.join(new)
		expect(t.obby.leave(new)).toBe(false)
		t.obby.leave(old)
		expect(t.obby.data(new)).toBeNil()
		expect(new:FindFirstChild("leaderstats")).toBeNil()
	end)
end)
