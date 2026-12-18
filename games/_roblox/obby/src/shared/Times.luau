--!strict
-- Best times and the leaderboard (T-36). Pure.
local Times = {}

-- True when `new` beats the saved best (no best yet counts as beaten).
function Times.better(best: number?, new: number): boolean
	return new > 0 and (best == nil or new < best)
end

-- "m:ss.cc", e.g. 65.3 -> "1:05.30".
function Times.format(seconds: number?): string
	if seconds == nil then
		return "--:--.--"
	end
	local cs = math.floor(seconds * 100 + 0.5)
	return string.format("%d:%02d.%02d", cs // 6000, (cs // 100) % 60, cs % 100)
end

export type Entry = { name: string, time: number? }

-- Fastest first; no time goes last; ties by name. Returns a new list.
function Times.rank(entries: { Entry }): { Entry }
	local out = table.clone(entries)
	table.sort(out, function(a: Entry, b: Entry): boolean
		if a.time ~= b.time then
			if a.time == nil then
				return false
			end
			if b.time == nil then
				return true
			end
			return a.time < b.time
		end
		return a.name < b.name
	end)
	return out
end

return Times
