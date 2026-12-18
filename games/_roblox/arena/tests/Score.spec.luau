local Score = rbx.require("src/shared/Score.luau")

local function names(list)
	local out = {}
	for _, e in list do
		table.insert(out, e.name)
	end
	return out
end

describe("arena score and leaderboard", function()
	it("counts kills, assists and deaths", function()
		local b = Score.new(100, 50)
		Score.add(b, "1", "ana")
		Score.add(b, "2", "ben")
		Score.add(b, "3", "cy")
		Score.knockout(b, "2", "1", { "3", "1", "3", "2" })
		expect(b.entries["1"].kills).toBe(1)
		expect(b.entries["1"].assists).toBe(0)
		expect(b.entries["3"].assists).toBe(1)
		expect(b.entries["2"].deaths).toBe(1)
		expect(Score.points(b, b.entries["1"])).toBe(100)
		expect(Score.points(b, b.entries["3"])).toBe(50)
	end)

	it("gives no kill for a self-knockout or a fall", function()
		local b = Score.new(100, 50)
		Score.add(b, "1", "ana")
		Score.knockout(b, "1", "1")
		Score.knockout(b, "1", nil)
		expect(b.entries["1"].kills).toBe(0)
		expect(b.entries["1"].deaths).toBe(2)
	end)

	it("ranks by points, then fewer deaths, then name", function()
		local b = Score.new(100, 50)
		for i, n in { "dee", "cy", "ben", "ana" } do
			Score.add(b, tostring(i), n)
		end
		b.entries["1"].kills = 2 -- dee 200
		b.entries["2"].kills = 1
		b.entries["2"].assists = 2 -- cy 200
		b.entries["2"].deaths = 1
		b.entries["3"].assists = 1 -- ben 50
		b.entries["4"].assists = 1 -- ana 50
		expect(names(Score.ranking(b))).toEqual({ "dee", "cy", "ana", "ben" })
		expect(Score.winner(b).name).toBe("dee")
		expect(Score.topKills(b)).toBe(2)
	end)

	it("has no winner when nobody scored, and resets between rounds", function()
		local b = Score.new(100, 50)
		Score.add(b, "1", "ana")
		expect(Score.winner(b)).toBeNil()
		Score.knockout(b, "1", nil)
		Score.add(b, "2", "ben")
		Score.knockout(b, "1", "2")
		Score.reset(b)
		expect(b.entries["2"].kills).toBe(0)
		expect(b.entries["1"].deaths).toBe(0)
	end)

	it("ignores players who left", function()
		local b = Score.new(100, 50)
		Score.add(b, "1", "ana")
		Score.add(b, "2", "ben")
		Score.remove(b, "2")
		Score.knockout(b, "1", "2", { "2" })
		expect(b.entries["2"]).toBeNil()
		expect(#Score.ranking(b)).toBe(1)
	end)
end)
