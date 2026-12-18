local Combat = rbx.require("src/shared/Combat.luau")

describe("arena combat rules", function()
	it("respects the cooldown and the range", function()
		expect(Combat.ready(nil, 0, 1)).toBe(true)
		expect(Combat.ready(5, 5.5, 1)).toBe(false)
		expect(Combat.ready(5, 6, 1)).toBe(true)
		expect(Combat.inRange(7, 7)).toBe(true)
		expect(Combat.inRange(7.1, 7)).toBe(false)
	end)

	it("knocks out at zero health, once", function()
		expect(Combat.hit(100, 34)).toEqual({ health = 66, knockedOut = false })
		expect(Combat.hit(30, 34)).toEqual({ health = 0, knockedOut = true })
		expect(Combat.hit(0, 34)).toEqual({ health = 0, knockedOut = false })
	end)

	it("gives assists to recent hitters other than the killer", function()
		local hits = { ["1"] = 10, ["2"] = 3, ["3"] = 12, ["4"] = 14 }
		expect(Combat.assisters(hits, "4", 15, 10)).toEqual({ "1", "3" })
	end)
end)
