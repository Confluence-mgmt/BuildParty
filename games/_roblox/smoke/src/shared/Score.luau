--!strict
-- Pure score logic (no Roblox API), so specs test it without mocks.
local Score = {}

Score.BASE_POINTS = 10
Score.MAX_STREAK = 5

-- Points for one pickup: the base, doubled for every two pickups in a row, capped at MAX_STREAK.
function Score.pointsFor(streak: number): number
	local s = math.clamp(math.floor(streak), 0, Score.MAX_STREAK)
	return Score.BASE_POINTS * 2 ^ (s // 2)
end

-- The total after a run of pickups; a miss (false) resets the streak.
function Score.total(pickups: { boolean }): number
	local total, streak = 0, 0
	for _, hit in pickups do
		if hit then
			total += Score.pointsFor(streak)
			streak += 1
		else
			streak = 0
		end
	end
	return total
end

-- The label the client shows.
function Score.label(points: number): string
	return string.format("Score: %d", points)
end

return Score
