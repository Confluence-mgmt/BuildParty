-- The tycoon server logic with a fake clock and the fake store.
local function setup(extra)
	local place = rbx.place()
	local Game = place.require("src/server/Game.luau")
	local Save = place.require("src/shared/Save.luau")
	local MemoryStore = place.require("src/shared/MemoryStore.luau")
	local Plot = place.require("src/shared/Plot.luau")
	local Config = place.require("src/shared/Config.luau")
	local store = MemoryStore.new()
	local now = { t = 0 }
	local opts = Game.saveOptions()
	opts.wait = function() end
	local folder = Plot.buildAll(place.game.Workspace)
	local g = Game.new({
		save = Save.new(store, opts),
		clock = function()
			return now.t
		end,
		plots = folder,
		joined = extra and extra.joined,
	})
	return { g = g, store = store, now = now, folder = folder, Config = Config, Game = Game }
end

local function player(name, id)
	local p = Instance.new("Player")
	p.Name = name
	p.UserId = id
	return p
end

describe("tycoon game", function()
	it("gives each joining player their own plot", function()
		local t = setup()
		local ana, ben = player("ana", 1), player("ben", 2)
		t.g.join(ana)
		t.g.join(ben)
		expect(t.g.plotOf(ana)).toBe(1)
		expect(t.g.plotOf(ben)).toBe(2)
		expect(t.folder.Plot1:GetAttribute("Owner")).toBe("ana")
		expect(ben:GetAttribute("Plot")).toBe(2)
		expect(ana.leaderstats.Cash.Value).toBe(0)
	end)

	it("pays income for whole ticks only", function()
		local t = setup()
		local ana = player("ana", 1)
		t.g.join(ana)
		t.now.t = 0.5
		expect(t.g.step()).toBe(0)
		t.now.t = 3.2
		expect(t.g.step()).toBe(3)
		expect(ana:GetAttribute("Cash")).toBe(3 * t.Config.BASE_INCOME)
		t.now.t = 4.1
		expect(t.g.step()).toBe(1)
		expect(ana.leaderstats.Cash.Value).toBe(4 * t.Config.BASE_INCOME)
	end)

	it("buys items in order and raises income", function()
		local t = setup()
		local ana = player("ana", 1)
		t.g.join(ana)
		local first, second = t.Config.ITEMS[1], t.Config.ITEMS[2]
		expect(t.g.buy(ana, first.id)).toBe("cash")
		t.g.economy(ana).cash = first.cost + second.cost
		expect(t.g.buy(ana, second.id)).toBe("locked")
		expect(t.g.buy(ana, first.id)).toBe("ok")
		expect(t.folder.Plot1:FindFirstChild("Item_" .. first.id)).toBeTruthy()
		expect(ana:GetAttribute("Income")).toBe(t.Config.BASE_INCOME + first.income)
		expect(t.g.buy(ana, second.id)).toBe("ok")
		expect(ana:GetAttribute("Cash")).toBe(0)
	end)

	it("saves on leave, frees the plot and restores everything on rejoin", function()
		local t = setup()
		local ana = player("ana", 1)
		t.g.join(ana)
		local first = t.Config.ITEMS[1]
		t.g.economy(ana).cash = first.cost + 7
		t.g.buy(ana, first.id)
		expect(t.g.leave(ana)).toBe(true)
		expect(t.store.data["player_1"]).toEqual({ v = 2, data = { cash = 7, owned = { first.id }, rebirths = 0 } })
		expect(t.folder.Plot1:GetAttribute("Owner")).toBeNil()
		expect(t.folder.Plot1:FindFirstChild("Item_" .. first.id)).toBeNil()
		local again = player("ana", 1)
		t.g.join(again)
		expect(again:GetAttribute("Cash")).toBe(7)
		expect(t.folder.Plot1:FindFirstChild("Item_" .. first.id)).toBeTruthy()
	end)

	it("migrates a version 1 save (money) and drops removed items", function()
		local t = setup()
		t.store.data["player_5"] = { v = 1, data = { money = 321, owned = { t.Config.ITEMS[1].id, "gone" } } }
		local cy = player("cy", 5)
		t.g.join(cy)
		expect(cy:GetAttribute("SaveOk")).toBe(true)
		expect(cy:GetAttribute("Cash")).toBe(321)
		expect(t.g.economy(cy).owned).toEqual({ [t.Config.ITEMS[1].id] = true })
		t.g.leave(cy)
		expect(t.store.data["player_5"].v).toBe(2)
		expect(t.store.data["player_5"].data.owned).toEqual({ t.Config.ITEMS[1].id })
	end)

	it("rebirths, resets the plot and saves at once", function()
		local t = setup()
		local ana = player("ana", 1)
		t.g.join(ana)
		local first = t.Config.ITEMS[1]
		t.g.economy(ana).cash = first.cost
		t.g.buy(ana, first.id)
		expect(t.g.rebirth(ana)).toBe(false)
		t.g.economy(ana).cash = t.Config.REBIRTH_COST
		expect(t.g.rebirth(ana)).toBe(true)
		expect(ana:GetAttribute("Rebirths")).toBe(1)
		expect(ana.leaderstats.Rebirths.Value).toBe(1)
		expect(t.folder.Plot1:FindFirstChild("Item_" .. first.id)).toBeNil()
		expect(t.store.data["player_1"].data.rebirths).toBe(1)
	end)

	it("leaves a player without a plot when all are taken", function()
		local t = setup()
		for i = 1, t.Config.PLOTS do
			t.g.join(player("p" .. i, i))
		end
		local late = player("late", 99)
		t.g.join(late)
		expect(t.g.plotOf(late)).toBeNil()
		expect(late:GetAttribute("Plot")).toBe(0)
		t.now.t = 5
		t.g.step()
		expect(late:GetAttribute("Cash")).toBe(0)
		expect(t.g.buy(late, t.Config.ITEMS[1].id)).toBe("unknown")
	end)

	it("never overwrites a save that failed to load", function()
		local t = setup()
		t.store.data["player_1"] = { v = 2, data = { cash = 5000, owned = {}, rebirths = 3 } }
		t.store:failNext(10)
		local ana = player("ana", 1)
		t.g.join(ana)
		expect(ana:GetAttribute("SaveOk")).toBe(false)
		expect(t.g.leave(ana)).toBe(false)
		expect(t.store.data["player_1"].data.cash).toBe(5000)
	end)

	it("cleans bad saved numbers", function()
		local s = setup().Game.fromData({ cash = -5.5, owned = "nope", rebirths = 2.9 })
		expect(s.cash).toBe(0)
		expect(s.rebirths).toBe(2)
		expect(s.owned).toEqual({})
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
		expect(t.g.plotOf(ana)).toBeNil()
		local ben = player("ben", 2)
		t.g.join(ben)
		expect(t.g.plotOf(ben)).toBe(1)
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
		t.g.economy(old).cash = 500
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
		expect(t.g.economy(new).cash).toBe(500)
		expect(t.g.leave(new)).toBe(true)
		expect(t.store.data["player_1"].data.cash).toBe(500)
	end)
end)

-- T-35b regressions (spot-check of PR 100): one live session per user.
describe("tycoon rejoin", function()
	it("holds an overlapping rejoin until the old session leaves, then gives it its own plot", function()
		local t = setup()
		local old, new = player("ana", 1), player("ana", 1)
		t.g.join(old)
		t.g.economy(old).cash = 500
		t.g.join(new)
		expect(t.g.plotOf(new)).toBeNil()
		expect(t.g.economy(new)).toBeNil()
		expect(t.g.buy(new, t.Config.ITEMS[1].id)).toBe("unknown")
		t.g.leave(old)
		expect(t.g.economy(new).cash).toBe(500)
		local mine = t.g.plotOf(new)
		expect(mine).toBe(1)
		local ben = player("ben", 2)
		t.g.join(ben)
		expect(t.g.plotOf(ben)).toBe(2)
		expect(t.folder:FindFirstChild("Plot1"):GetAttribute("Owner")).toBe("ana")
		expect(t.folder:FindFirstChild("Plot2"):GetAttribute("Owner")).toBe("ben")
	end)

	it("keeps the old session's final save when the rejoin lands during it", function()
		local t = setup()
		local old, new = player("ana", 1), player("ana", 1)
		t.g.join(old)
		t.g.economy(old).cash = 500
		local update = t.store.UpdateAsync
		local once = true
		t.store.UpdateAsync = function(self, key, fn)
			if once then
				once = false
				t.g.join(new)
				-- Still saving: the rejoin must not have loaded yet.
				expect(t.g.economy(new)).toBeNil()
			end
			return update(self, key, fn)
		end
		t.g.leave(old)
		t.store.UpdateAsync = update
		expect(t.g.economy(new).cash).toBe(500)
		t.g.leave(new)
		expect(t.store.data["player_1"].data.cash).toBe(500)
	end)

	it("never loads a held rejoin that leaves first", function()
		local t = setup()
		local old, new = player("ana", 1), player("ana", 1)
		t.g.join(old)
		t.g.join(new)
		expect(t.g.leave(new)).toBe(false)
		t.g.leave(old)
		expect(t.g.plotOf(new)).toBeNil()
		expect(new:FindFirstChild("leaderstats")).toBeNil()
	end)

	it("tells Main when a held join completes, so the character goes to the plot", function()
		local done = {}
		local t = setup({
			joined = function(p)
				table.insert(done, p)
			end,
		})
		local old, new = player("ana", 1), player("ana", 1)
		t.g.join(old)
		t.g.join(new)
		expect(#done).toBe(1)
		t.g.leave(old)
		expect(#done).toBe(2)
		expect(done[2]).toBe(new)
	end)

	it("gives a freed plot to the player who has waited longest for one", function()
		local t = setup()
		local list = {}
		for i = 1, t.Config.PLOTS do
			list[i] = player("p" .. i, i)
			t.g.join(list[i])
		end
		local late1, late2 = player("late1", 100), player("late2", 101)
		t.g.join(late1)
		t.g.join(late2)
		expect(t.g.plotOf(late1)).toBeNil()
		expect(t.g.plotOf(late2)).toBeNil()
		t.g.leave(list[2])
		expect(t.g.plotOf(late1)).toBe(2)
		expect(t.g.plotOf(late2)).toBeNil()
		expect(t.folder:FindFirstChild("Plot2"):GetAttribute("Owner")).toBe("late1")
		expect(late1:GetAttribute("Plot")).toBe(2)
		t.g.leave(list[1])
		expect(t.g.plotOf(late2)).toBe(1)
	end)

	it("does not hold the user's session when a join breaks before the player is added", function()
		local t = setup()
		local fromData = t.Game.fromData
		t.Game.fromData = function()
			error("broken save data")
		end
		local first = player("ana", 1)
		t.g.join(first)
		t.Game.fromData = fromData
		expect(t.g.plotOf(first)).toBeNil()
		local again = player("ana", 1)
		t.g.join(again)
		expect(t.g.plotOf(again)).toBe(1)
		expect(again:GetAttribute("SaveOk")).toBe(true)
	end)
end)
