--!strict
-- One player's run through the obby (T-36). Pure: no Roblox API, so specs
-- test it directly. Stages are 1..count; stage 1 is the start pad and
-- `count` is the finish.
--
-- * Checkpoints only advance in order: touching stage + 1 advances, any
--   other checkpoint is ignored (no skipping ahead, no going back).
-- * Touching stage 1 starts the timer; touching the finish stops it.
-- * After a finish, touching stage 1 again starts a new run.
local Progress = {}

export type State = {
	stage: number, -- last checkpoint reached (0 = not started)
	count: number,
	startedAt: number?,
	finishedAt: number?,
}

export type Result = "started" | "advanced" | "finished" | "ignored"

function Progress.new(count: number): State
	assert(count >= 2, "an obby needs a start and a finish")
	return { stage = 0, count = count, startedAt = nil, finishedAt = nil }
end

function Progress.finished(s: State): boolean
	return s.finishedAt ~= nil
end

function Progress.touch(s: State, index: number, now: number): Result
	if index == 1 and (s.stage == 0 or Progress.finished(s)) then
		s.stage = 1
		s.startedAt = now
		s.finishedAt = nil
		return "started"
	end
	if Progress.finished(s) or index ~= s.stage + 1 then
		return "ignored"
	end
	s.stage = index
	if index == s.count then
		s.finishedAt = now
		return "finished"
	end
	return "advanced"
end

-- Seconds on the clock: running time, the final time, or 0 before the start.
function Progress.elapsed(s: State, now: number): number
	if not s.startedAt then
		return 0
	end
	return (s.finishedAt or now) - s.startedAt
end

-- Where a respawning player appears: their last checkpoint, or the start
-- pad before the start and after a finish (so they can run again).
function Progress.respawnStage(s: State): number
	if Progress.finished(s) then
		return 1
	end
	return math.max(s.stage, 1)
end

return Progress
