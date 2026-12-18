local Economy = rbx.require("src/shared/Economy.luau")

local ITEMS = {
	{ id = "a", name = "A", cost = 10, income = 2 },
	{ id = "b", name = "B", cost = 50, income = 5, requires = "a" },
	{ id = "c", name = "C", cost = 200, income = 20, requires = "b" },
}
local RULES = { baseIncome = 1, rebirthCost = 100, rebirthBonus = 0.5 }

describe("tycoon economy", function()
	it("earns the base income per tick and more per item", function()
		local s = Economy.new()
		expect(Economy.incomePerTick(s, ITEMS, RULES)).toBe(1)
		expect(Economy.tick(s, ITEMS, RULES, 5)).toBe(5)
		expect(s.cash).toBe(5)
		s.owned.a = true
		s.owned.b = true
		expect(Economy.incomePerTick(s, ITEMS, RULES)).toBe(8)
		Economy.tick(s, ITEMS, RULES)
		expect(s.cash).toBe(13)
		expect(Economy.tick(s, ITEMS, RULES, -3)).toBe(0)
	end)

	it("buys only with enough cash, in order, once", function()
		local s = Economy.new()
		expect(Economy.buy(s, ITEMS, "a")).toBe("cash")
		s.cash = 100
		expect(Economy.buy(s, ITEMS, "b")).toBe("locked")
		expect(Economy.buy(s, ITEMS, "a")).toBe("ok")
		expect(s.cash).toBe(90)
		expect(Economy.buy(s, ITEMS, "a")).toBe("owned")
		expect(Economy.buy(s, ITEMS, "b")).toBe("ok")
		expect(s.cash).toBe(40)
		expect(Economy.buy(s, ITEMS, "c")).toBe("cash")
		expect(Economy.buy(s, ITEMS, "zzz")).toBe("unknown")
		expect(s.cash).toBe(40)
	end)

	it("shows only the next buttons in order", function()
		local s = Economy.new()
		expect(Economy.available(s, ITEMS)).toEqual({ "a" })
		s.owned.a = true
		expect(Economy.available(s, ITEMS)).toEqual({ "b" })
	end)

	it("rebirths for a doubling cost, resets and raises income", function()
		local s = Economy.new()
		s.cash = 99
		expect(Economy.rebirth(s, RULES)).toBe(false)
		s.cash = 150
		s.owned.a = true
		expect(Economy.rebirth(s, RULES)).toBe(true)
		expect(s.cash).toBe(0)
		expect(s.owned).toEqual({})
		expect(s.rebirths).toBe(1)
		expect(Economy.rebirthCost(s, RULES)).toBe(200)
		expect(Economy.multiplier(s, RULES)).toBe(1.5)
		s.owned.a = true
		expect(Economy.incomePerTick(s, ITEMS, RULES)).toBe(5) -- (1 + 2) * 1.5 = 4.5, rounded
	end)
end)
