--!strict
-- The starter weapon's rules (T-36). Pure; the server applies them.
local Combat = {}

export type Hit = { health: number, knockedOut: boolean }

function Combat.ready(lastSwing: number?, now: number, cooldown: number): boolean
	return lastSwing == nil or now - lastSwing >= cooldown
end

function Combat.inRange(distance: number, range: number): boolean
	return distance >= 0 and distance <= range
end

-- Damage to a target that still has `health`; a hit on 0 health does nothing.
function Combat.hit(health: number, damage: number): Hit
	if health <= 0 then
		return { health = health, knockedOut = false }
	end
	local left = math.max(0, health - damage)
	return { health = left, knockedOut = left == 0 }
end

-- Who gets the assist: everyone who hit the victim in the last `window`
-- seconds, except the killer. `hits` maps attacker id -> last hit time.
function Combat.assisters(hits: { [string]: number }, killer: string?, now: number, window: number): { string }
	local out = {}
	for id, t in hits do
		if id ~= killer and now - t <= window then
			table.insert(out, id)
		end
	end
	table.sort(out)
	return out
end

return Combat
