--!strict
-- The arena's round state machine (T-36). Pure: the server calls step()
-- with the time and the player count, and acts on the events it returns.
--
--   waiting   -> countdown  when at least minPlayers are in
--   countdown -> waiting    when players drop below minPlayers
--   countdown -> fighting   when the countdown ends ("start")
--   fighting  -> results    on the time limit, the kill target, or too few
--                           players left ("finish")
--   results   -> waiting    when the results time ends ("reset")
local Round = {}

export type Phase = "waiting" | "countdown" | "fighting" | "results"
export type Event = "countdown" | "cancel" | "start" | "finish" | "reset"
export type Reason = "time" | "target" | "players"

export type Config = {
	minPlayers: number,
	countdown: number,
	roundLength: number,
	resultsLength: number,
	killTarget: number,
}

export type State = {
	phase: Phase,
	endsAt: number?,
	round: number, -- rounds started so far
	reason: Reason?, -- why the last round finished
	config: Config,
}

export type Info = { players: number, topScore: number }

function Round.new(config: Config): State
	assert(config.minPlayers >= 1, "minPlayers must be at least 1")
	return { phase = "waiting", endsAt = nil, round = 0, reason = nil, config = config }
end

local function enter(s: State, phase: Phase, endsAt: number?)
	s.phase = phase
	s.endsAt = endsAt
end

-- Advances at most one transition; returns the event, or nil.
function Round.step(s: State, now: number, info: Info): Event?
	local c = s.config
	if s.phase == "waiting" then
		if info.players >= c.minPlayers then
			enter(s, "countdown", now + c.countdown)
			return "countdown"
		end
	elseif s.phase == "countdown" then
		if info.players < c.minPlayers then
			enter(s, "waiting", nil)
			return "cancel"
		end
		if now >= (s.endsAt :: number) then
			s.round += 1
			s.reason = nil
			enter(s, "fighting", now + c.roundLength)
			return "start"
		end
	elseif s.phase == "fighting" then
		local reason: Reason? = if info.players < c.minPlayers
			then "players"
			elseif info.topScore >= c.killTarget then "target"
			elseif now >= (s.endsAt :: number) then "time"
			else nil
		if reason then
			s.reason = reason
			enter(s, "results", now + c.resultsLength)
			return "finish"
		end
	elseif s.phase == "results" then
		if now >= (s.endsAt :: number) then
			enter(s, "waiting", nil)
			return "reset"
		end
	end
	return nil
end

-- Whole seconds left in the current phase (0 when it has no timer).
function Round.secondsLeft(s: State, now: number): number
	if not s.endsAt then
		return 0
	end
	return math.max(0, math.ceil(s.endsAt - now))
end

return Round
