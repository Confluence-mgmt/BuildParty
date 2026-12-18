local Times = rbx.require("src/shared/Times.luau")

describe("obby times and leaderboard", function()
	it("only improves the best time", function()
		expect(Times.better(nil, 30)).toBe(true)
		expect(Times.better(30, 29.9)).toBe(true)
		expect(Times.better(30, 30)).toBe(false)
		expect(Times.better(30, 31)).toBe(false)
		expect(Times.better(nil, 0)).toBe(false)
	end)

	it("formats times", function()
		expect(Times.format(65.3)).toBe("1:05.30")
		expect(Times.format(9.999)).toBe("0:10.00")
		expect(Times.format(0)).toBe("0:00.00")
		expect(Times.format(nil)).toBe("--:--.--")
	end)

	it("ranks fastest first, no time last, ties by name", function()
		local ranked = Times.rank({
			{ name = "cy", time = nil },
			{ name = "ben", time = 40 },
			{ name = "ana", time = 40 },
			{ name = "dee", time = 12 },
			{ name = "al", time = nil },
		})
		local names = {}
		for _, e in ranked do
			table.insert(names, e.name)
		end
		expect(names).toEqual({ "dee", "ana", "ben", "al", "cy" })
	end)
end)
