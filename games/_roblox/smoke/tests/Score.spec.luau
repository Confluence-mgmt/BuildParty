local Score = rbx.require("src/shared/Score.luau")

describe("Score", function()
	it("gives base points with no streak", function()
		expect(Score.pointsFor(0)).toBe(10)
	end)

	it("doubles every two pickups in a row and caps the streak", function()
		expect(Score.pointsFor(2)).toBe(20)
		expect(Score.pointsFor(4)).toBe(40)
		expect(Score.pointsFor(99)).toBe(Score.pointsFor(Score.MAX_STREAK))
	end)

	it("resets the streak on a miss", function()
		expect(Score.total({ true, true, true })).toBe(10 + 10 + 20)
		expect(Score.total({ true, true, false, true })).toBe(10 + 10 + 10)
	end)

	it("formats the label", function()
		expect(Score.label(42)).toBe("Score: 42")
	end)
end)
