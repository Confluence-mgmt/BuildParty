--!strict
-- Round score and leaderboard math (T-36). Pure. Players are keyed by a
-- string id (the server uses tostring(UserId)).
local Score = {}

export type Entry = { id: string, name: string, kills: number, assists: number, deaths: number }
export type Board = { entries: { [string]: Entry }, killPoints: number, assistPoints: number }

function Score.new(killPoints: number, assistPoints: number): Board
	return { entries = {}, killPoints = killPoints, assistPoints = assistPoints }
end

function Score.add(b: Board, id: string, name: string): Entry
	local e = b.entries[id]
	if not e then
		e = { id = id, name = name, kills = 0, assists = 0, deaths = 0 }
		b.entries[id] = e
	end
	return e
end

function Score.remove(b: Board, id: string)
	b.entries[id] = nil
end

function Score.reset(b: Board)
	for _, e in b.entries do
		e.kills, e.assists, e.deaths = 0, 0, 0
	end
end

-- Records a knockout. A self-knockout (or none) counts only the death; the
-- killer never also gets an assist, and each assister counts once.
function Score.knockout(b: Board, victim: string, killer: string?, assisters: { string }?)
	local v = b.entries[victim]
	if v then
		v.deaths += 1
	end
	local k = if killer and killer ~= victim then b.entries[killer] else nil
	if k then
		k.kills += 1
	end
	local seen: { [string]: boolean } = {}
	for _, id in assisters or {} do
		if id ~= victim and id ~= killer and not seen[id] then
			seen[id] = true
			local a = b.entries[id]
			if a then
				a.assists += 1
			end
		end
	end
end

function Score.points(b: Board, e: Entry): number
	return e.kills * b.killPoints + e.assists * b.assistPoints
end

-- Highest points first; ties by fewer deaths, then name, then id.
function Score.ranking(b: Board): { Entry }
	local list = {}
	for _, e in b.entries do
		table.insert(list, e)
	end
	table.sort(list, function(x: Entry, y: Entry): boolean
		local px, py = Score.points(b, x), Score.points(b, y)
		if px ~= py then
			return px > py
		end
		if x.deaths ~= y.deaths then
			return x.deaths < y.deaths
		end
		if x.name ~= y.name then
			return x.name < y.name
		end
		return x.id < y.id
	end)
	return list
end

-- The round's winner: the top of the ranking, or nil when nobody scored.
function Score.winner(b: Board): Entry?
	local top = Score.ranking(b)[1]
	return if top and Score.points(b, top) > 0 then top else nil
end

function Score.topKills(b: Board): number
	local most = 0
	for _, e in b.entries do
		most = math.max(most, e.kills)
	end
	return most
end

return Score
