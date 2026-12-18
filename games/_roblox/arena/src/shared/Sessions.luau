--!strict
-- One live session per user (T-35b). Pure. Roblox can hand a server a
-- second Player object for a user whose first one has not finished leaving
-- (a quick rejoin). If both sessions load and save at once, the new one
-- reads the record from before the old one's final save and later writes
-- over it, and per-user state (a plot, a board entry) is shared.
--
-- So each kit's join goes through enter(): the first session of a user
-- starts at once; a later one waits until the active session calls
-- finish() (after its leave has saved), then starts. A waiting session
-- that leaves first is dropped with cancel(). The same file is in every kit.
local Sessions = {}

export type Sessions = {
	-- Starts `start` now (true) or once the user's active session finishes (false).
	enter: (userId: number, session: any, start: () -> ()) -> boolean,
	-- Drops a waiting session; true if it was waiting.
	cancel: (userId: number, session: any) -> boolean,
	-- The active session is done (saved and released): start the next waiting one.
	finish: (userId: number, session: any) -> (),
	isActive: (userId: number, session: any) -> boolean,
	isWaiting: (userId: number, session: any) -> boolean,
}

type Waiting = { session: any, start: () -> () }

function Sessions.new(): Sessions
	local active: { [number]: any } = {}
	local waiting: { [number]: { Waiting } } = {}
	local s = {} :: Sessions

	local function indexOf(userId: number, session: any): number?
		for i, w in waiting[userId] or {} do
			if w.session == session then
				return i
			end
		end
		return nil
	end

	function s.enter(userId: number, session: any, start: () -> ()): boolean
		if active[userId] == session or indexOf(userId, session) then
			return false
		end
		if active[userId] == nil then
			active[userId] = session
			start()
			return true
		end
		local queue = waiting[userId] or {}
		waiting[userId] = queue
		table.insert(queue, { session = session, start = start })
		return false
	end

	function s.cancel(userId: number, session: any): boolean
		local i = indexOf(userId, session)
		if not i then
			return false
		end
		local queue = waiting[userId]
		table.remove(queue, i)
		if #queue == 0 then
			waiting[userId] = nil
		end
		return true
	end

	function s.finish(userId: number, session: any)
		if active[userId] ~= session then
			return
		end
		active[userId] = nil
		local queue = waiting[userId]
		if not queue then
			return
		end
		local nextUp = table.remove(queue, 1) :: Waiting
		if #queue == 0 then
			waiting[userId] = nil
		end
		active[userId] = nextUp.session
		nextUp.start()
	end

	function s.isActive(userId: number, session: any): boolean
		return active[userId] == session
	end

	function s.isWaiting(userId: number, session: any): boolean
		return indexOf(userId, session) ~= nil
	end

	return s
end

return Sessions
